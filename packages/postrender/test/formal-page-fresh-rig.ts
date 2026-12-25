/**
 * THE PAGE FRESH RIG (internal/notes/FORMAL.md, "Rigs"): a stored page's freshness at origin and
 * at one edge, driven along every step of the design PageFresh
 * (internal/formal/designs/PageFresh.tla), comparing origin's leaf, the edge's copy, each process's
 * refreshes, the region's lease, the edge's refreshes in flight, the second purge owed and each
 * answer with the design's state after each step.
 *
 * Real code: two origin processes, each `postrender()` through core's real handle (test/harness.ts)
 * over one backend they share, so the vary store, `FRESH`, the refresh flight and the lease
 * (`meta` `ifAbsent`), the grants (`grant_life`, the target's grant and core's verdict), the evict
 * and its two purges (`purger`) are the code's. An edge that ages from `read` is the real Cloudflare
 * half (`cloudflare().fetch`: `edgeAge`, its own marked refresh and `learn`'s
 * `CLOUDFLARE_MAX_FILL_MS`) over an emulated Cache API; an edge that ages from its own put is a
 * cache that keeps what core's verdict grants, `s-maxage` and `stale-if-error`.
 *
 * Stand-ins, said here: one step of the design's time is `CLOUDFLARE_MAX_FILL_MS` (30 s), so the
 * design's `MaxFill` is the half's own bound and each target's `maxFillMs`; the app's `ttl` and
 * `sie` are one step and its `swr` none or one. The page reads one vary, `c:x` (a cookie every
 * visitor sends), whose owner's `changesAt` is three steps in. The edge knows the page's nodes from
 * the start and a purge drops pages only (losing a node is EdgeWalk's). The page's render is the
 * rig's: it writes the content's version and the step it read at, fails with a 500, or answers 404,
 * as the design's `mode` says; a refresh's render (origin's own, `x-ogygia-refresh`) waits on a gate
 * the design's `RefreshEnds` opens. The edge's own refreshes reach origin at the request, and their
 * answers are held until the design's `FillLands`. A leaf or copy past its last stale end is no
 * copy at all: no tier serves it, so the rig compares the live ones only, and two ends already
 * past are the same end. One walk's few purges are within any CDN's rate, so the targets' purge
 * pacing is off: no purge waits on the outbox's timer. The edge that ages from its put forwards
 * the key origin's own walk makes (`og-key`, learned from a first answer's `og-chain`), as a CDN
 * that keys on it does; without it origin grants nothing.
 */
import { vi } from 'vitest';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import { facts_of } from '../../core/src/plugin/facts.ts';
import type { VaryEntry, VaryOwner } from '../../core/src/plugin/vary.ts';
import { memory } from '../src/backends/memory.ts';
import { CLOUDFLARE_MAX_FILL_MS } from '../src/defaults.ts';
import { defineEdge } from '../src/define-edge.ts';
import { cloudflare as cloudflare_half, learn } from '../src/edge/cloudflare-half.ts';
import { parseBypass, parseChain, parseEdgeCache } from '../src/edge/wire.ts';
import { mtls } from '../src/mtls.ts';
import {
	INTERNALS,
	postrender,
	REFRESH_HEADER,
	TRACE_HEADER,
	type Internals,
	type Postrender
} from '../src/postrender.ts';
import { cloudflare as cloudflare_target } from '../src/targets/cloudflare.ts';
import type { Backend, EdgeTarget, PageEntry } from '../src/types.ts';
import { app, html_page, type App } from './harness.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'PageFresh';

type Leaf = { on: boolean; r: number; ver: number; fu: number; su: number; eu: number };
type Ans = { how: string; ver: number; failed: boolean; oerr: boolean; within: boolean };
type Refresh = { n: number; r: number; ver: number };
type State = {
	now: number;
	swr: number;
	aging: 'read' | 'put';
	ver: number;
	mode: string;
	leaf: Leaf;
	copy: Leaf;
	refresh: Record<string, Refresh>;
	lease: string;
	fill: { on: boolean; t0: number; copy: Leaf };
	purge2: number;
	gone: boolean;
	ans: Ans;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const PROCESSES = ['p1', 'p2'] as const;
type Process = (typeof PROCESSES)[number];

/** One step of the design's time, in ms and in seconds. */
const U = CLOUDFLARE_MAX_FILL_MS;
const U_SEC = U / 1000;
const T0 = Date.UTC(2026, 0, 1);
const CHANGE = 3;
/** What core says of a render that ended past its own freshness (`render_outlived_ttl`). */
const OUTLIVED = 'took longer than its own freshness';
const HOST = 'app.test';
const PATH = '/p';
const PIN = 'ab'.repeat(32);
const PROOF = 'x-rig-edge-pin';
/** The refresh lease's key in `meta` (postrender's `run_refresh`). */
const LEASE = '\0og:lease:';
const VARY = 'c:x';
const COOKIE = 'c=x';
const BODY_RE = /v(\d+)\|r(\d+)/;
const NO_LEAF: Leaf = { on: false, r: 0, ver: 0, fu: 0, su: 0, eu: 0 };
const NO_ANS: Ans = { how: 'none', ver: 0, failed: false, oerr: false, within: false };

const at = (step: number): number => T0 + step * U;
const steps_of = (ms: number): number => (ms - T0) / U;
const ver_of = (body: string): number => Number(BODY_RE.exec(body)?.[1] ?? -1);
const read_of = (body: string): number => Number(BODY_RE.exec(body)?.[2] ?? -1);

const flush = async () => {
	for (let i = 0; i < 16; i++) {
		vi.advanceTimersByTime(0);
		await new Promise<void>((r) => setImmediate(r));
	}
};

/** How long, in real time, the rig gives work off the event loop (a response's hashing runs on
 *  libuv's threadpool, behind whatever else holds it on a loaded machine) before a step that has
 *  not settled counts: it is spent only on a step that is still waiting, which no walk of the
 *  code or of a planted bug the rig tells apart takes. */
const OFF_LOOP_MS = 10_000;

/** `p`, or a difference when it is still waiting after every step of work the rig can run: what
 *  the design takes as one step never waits on another. Only `p` ending settles it: the fake clock
 *  stands still while the rig waits, so work off the event loop has its real time and a request
 *  that waits on a timer is still waiting at the end. Then the clock moves, to say whether a timer
 *  would have let it go on. */
async function settled<T>(p: Promise<T>, what: string): Promise<T> {
	let done = false;
	const out = p.finally(() => {
		done = true;
	});
	const until = process.hrtime.bigint() + BigInt(OFF_LOOP_MS) * 1_000_000n;
	while (!done && process.hrtime.bigint() < until) await flush();
	if (!done) {
		const timers = vi.getTimerCount();
		let ms = 0;
		for (; ms < 5000 && !done; ms += 10) {
			vi.advanceTimersByTime(10);
			await flush();
		}
		throw new Waited(
			`${what} is still waiting after ${OFF_LOOP_MS} ms of real time (timers ${timers}; ${done ? `went on once the clock moved ${ms} ms` : 'stuck'})`
		);
	}
	return out;
}

class Waited extends Error {}

/** The page's one vary: the cookie `c`, changing three steps in. */
const OWNER: VaryOwner = {
	prefix: 'c:',
	cookies: ['c'],
	recompute: (request) => /(?:^|;\s*)c=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1],
	carrier: (name) => (name === VARY ? { edge: [{ cookie: 'c' }] } : undefined),
	changesAt: () => at(CHANGE),
	inputs: (_name, value) => ({ cookies: { c: value } })
};

/** A leaf or copy's ends, in steps, from its read and its fresh, swr and sie seconds. */
function ends(
	r_ms: number,
	until_ms: number,
	ttl: number,
	swr: number,
	sie: number,
	ver: number
): Leaf {
	const r = steps_of(r_ms);
	const until = until_ms === Infinity ? Infinity : steps_of(until_ms);
	const end = (s: number) => Math.min(r + s / U_SEC, until);
	return { on: true, r, ver, fu: end(ttl), su: end(ttl + swr), eu: end(ttl + swr + sie) };
}

/** A refresh render waiting on the design's `RefreshEnds`. */
interface Gate {
	readonly p: Process;
	readonly r: number;
	readonly ver: number;
	open(): void;
}

/** An edge refresh's answer, held until the design's `FillLands`. */
interface Held {
	readonly t0: number;
	release(): void;
}

class Rig {
	now = 0;
	ver = 0;
	mode = 'ok';
	ans: Ans = NO_ANS;
	purge2 = 0;
	readonly gates: Gate[] = [];
	readonly held: Held[] = [];
	readonly pending: Promise<unknown>[] = [];
	readonly warns: unknown[][] = [];
	/** Refreshes that ended past their own freshness whose warning has not come yet. */
	outlived_owed = 0;
	readonly shared: Backend;
	/** The region's lease, by its key: the process that took it. */
	readonly leases = new Map<string, Process>();
	readonly leaf_keys = new Set<string>();
	readonly stores = {} as Record<Process, Postrender>;
	readonly procs = {} as Record<Process, App>;
	/** The Cache API (aging `read`): pages and nodes by URL. */
	readonly cache = new Map<string, { status: number; headers: Headers; body: string }>();
	/** The put cache's copy (aging `put`). */
	put_copy: { body: string; fu: number; eu: number } | null = null;
	/** The page's `og-key` for the visitor's value, as origin's chain names it: what an edge that
	 *  ages from its own put forwards (its function's key from its nodes, CloudFront's). */
	key = '';
	/** The app that teaches the edge the page's nodes (`start`). */
	teacher: Postrender | null = null;
	/** The process the visitor's request reaches; what origin answered it. */
	to: Process = 'p1';
	visitor: Response | null = null;
	readonly half;

	readonly swr: number;
	readonly aging: 'read' | 'put';

	constructor(swr: number, aging: 'read' | 'put') {
		this.swr = swr;
		this.aging = aging;
		const store = memory({ maxBytes: 1 << 22 });
		// one store both processes share, its calls atomic, as a region's shared backend is
		this.shared = { ...store, caps: { ...store.caps, shared: true, atomicCompare: true } };
		for (const p of PROCESSES) {
			const pr = postrender({
				backend: this.view(p),
				edges: [this.target()],
				edgeOrigin: mtls({ pins: [PIN], via: { header: PROOF, format: 'sha256-hex' } }),
				fresh: { ttl: U_SEC, swr: swr * U_SEC, sie: U_SEC },
				header: true
			});
			this.stores[p] = pr;
			this.procs[p] = app({ postrender: pr, vary: { owners: [ownerHandle(OWNER)] } }, (event) =>
				this.render(p, event.request)
			);
		}
		this.half = cloudflare_half({ origin: `https://${HOST}`, programs: {} });
	}

	/** What the code said: a warning or an error, but the one an outlived refresh owes. */
	say(said: unknown[]): void {
		if (this.outlived_owed > 0 && said.some((x) => String(x).includes(OUTLIVED))) {
			this.outlived_owed--;
			return;
		}
		this.warns.push(said);
	}

	/** Ends every process's own timers and its store (and the teacher's): a walk leaves none behind
	 *  for the next. */
	close(): void {
		for (const pr of [...Object.values(this.stores), this.teacher])
			if (pr !== null) (pr as unknown as { [INTERNALS]: Internals })[INTERNALS].close();
	}

	/** The shared backend as process `p` sees it: the lease it takes is named for it. */
	view(p: Process): Backend {
		const s = this.shared;
		return {
			...s,
			put: async (key, entry, o) => {
				if (entry.kind === 'leaf') this.leaf_keys.add(key);
				return s.put(key, entry, o);
			},
			meta: {
				get: (key) => s.meta.get(key),
				put: async (key, value, o) => {
					const took = await s.meta.put(key, value, o);
					if (took && key.startsWith(LEASE)) this.leases.set(key, p);
					return took;
				},
				delete: async (key, value) => {
					const gave = await s.meta.delete(key, value);
					if (gave) this.leases.delete(key);
					return gave;
				}
			}
		};
	}

	/** The edge's target; the teacher's is Cloudflare's, whose answers name the chain. */
	target(aging: 'read' | 'put' = this.aging): EdgeTarget {
		const purge = async (sel: { tags?: readonly string[] }) => {
			if (!sel.tags?.length) return;
			for (const url of this.cache.keys()) if (url.includes('__og=')) this.cache.delete(url);
			this.put_copy = null;
		};
		if (aging === 'read') {
			const t = cloudflare_target({
				zoneId: 'z',
				apiToken: 't',
				site: `https://${HOST}`,
				origin: HOST
			});
			return {
				...t,
				// (one walk's few purges are within any CDN's rate: none waits on its pacing)
				caps: { ...t.caps, purge: { ...t.caps.purge, perSecond: Infinity } },
				purge,
				check: async () => ({ ok: true })
			} as EdgeTarget;
		}
		return defineEdge<'cache-control'>({
			name: 'shared-cache',
			caps: {
				nodes: 'none',
				tags: { header: 'x-rig-tags', max: 100, maxTagBytes: 1024, maxHeaderBytes: 16_000 },
				purge: { perCall: 100, perSecond: Infinity, latencyMs: 1 },
				maxFillMs: U,
				freshness: 'cache-control',
				stale: { sie: true, swr: 'unmarked' },
				esi: 'none',
				views: 'log',
				prefixPurge: false
			},
			grant: (g: { tags: readonly string[] }) => ({ 'x-rig-tags': g.tags.join(',') }),
			purge,
			check: async () => ({ ok: true })
		} as never);
	}

	/** The rig's page: the content's version and the step it read at, as `mode` says. */
	render(p: Process, request: Request): Response | Promise<Response> {
		facts_of(request).reads.vary(VARY, 'x');
		const by_mode = (ver: number, r: number): Response =>
			this.mode === 'ok'
				? html_page(`v${ver}|r${r}`)
				: new Response(this.mode, { status: this.mode === 'fail' ? 500 : 404 });
		if (request.headers.get(REFRESH_HEADER) === null) return by_mode(this.ver, this.now);
		const { ver, now: r } = this;
		return new Promise<Response>((done) => {
			this.gates.push({ p, r, ver, open: () => done(by_mode(ver, r)) });
		});
	}

	/** Origin's answer to a forwarded request, from the process the visitor reaches. */
	async origin(request: Request): Promise<Response> {
		const headers: Record<string, string> = { [PROOF]: PIN };
		for (const [k, v] of request.headers) headers[k] = v;
		const got = await this.procs[this.to].serve(new URL(request.url).pathname, { headers });
		return new Response(got.body, got.response);
	}

	/** The edge knows the page's nodes from the start: those origin's chain names, as `learn`
	 *  keeps them, taught by an app of its own so origin's store starts empty. */
	async start(): Promise<void> {
		vi.setSystemTime(at(0));
		this.teacher = postrender({
			backend: memory({ maxBytes: 1 << 20 }),
			bus: { publish: async () => {}, subscribe() {} },
			header: true,
			edges: [this.target('read')],
			edgeOrigin: mtls({ pins: [PIN], via: { header: PROOF, format: 'sha256-hex' } })
		});
		const teacher = app(
			{
				postrender: this.teacher,
				vary: { owners: [ownerHandle(OWNER)] }
			},
			(event) => {
				facts_of(event.request).reads.vary(VARY, 'x');
				return html_page('teach');
			}
		);
		const got = await teacher.serve(PATH, {
			headers: { [PROOF]: PIN, cookie: COOKIE, 'og-key': 'l.%2Fp' }
		});
		const h = got.response.headers;
		const chain = parseChain(h.get('og-chain') ?? '', parseBypass(h.get('og-bypass')));
		if (chain === null) throw new Error('the page fresh rig: origin named no chain');
		// (the chain names the leaf as a node read's key, `n.`: the page's own key is `l.`)
		this.key = `l.${chain.leaf.slice(2)}`;
		if (this.aging !== 'read') return;
		const fill = await learn(
			new Response(got.body, got.response),
			'https://unused/',
			'l.%2Fp',
			HOST,
			at(0)
		);
		if (fill === null || fill.nodes.length === 0)
			throw new Error('the page fresh rig: origin taught the edge no nodes');
		for (const n of fill.nodes) await this.cache_put(n.url, n.res!);
		await flush();
	}

	async cache_put(url: string, res: Response): Promise<void> {
		this.cache.set(url, {
			status: res.status,
			headers: new Headers(res.headers),
			body: await res.text()
		});
	}

	cache_match(url: string): Response | undefined {
		const c = this.cache.get(url);
		return c ? new Response(c.body, { status: c.status, headers: c.headers }) : undefined;
	}

	/** A visitor's request at the edge; what the edge does not answer goes to process `p`. */
	async request(p: Process): Promise<void> {
		this.to = p;
		this.visitor = null;
		const within = this.leaf_age() === 'sie';
		if (this.aging === 'read') {
			const before = this.cache_copy();
			// this request's own work after its answer: an earlier one's, waiting on its FillLands,
			// is not this request's to wait for
			const mine: Promise<unknown>[] = [];
			const holding = this.held.length;
			const out = await this.half.fetch(
				new Request(`https://${HOST}${PATH}`, { headers: { cookie: COOKIE, 'cf-ray': 'rig' } }),
				{},
				{ waitUntil: (q: Promise<unknown>) => void mine.push(q) }
			);
			const body = await out.text();
			this.ans = this.answer(out.status, body, before, within);
			// the edge's puts after the body ended, this step's (`settled` waits on the request), but
			// for an own refresh it started, whose answer waits for the design's FillLands
			if (this.held.length === holding) await Promise.all(mine);
			else this.pending.push(...mine);
			return;
		}
		const c = this.put_copy;
		if (c && this.now < c.fu) {
			this.ans = { ...NO_ANS, how: 'fresh', ver: ver_of(c.body) };
			return;
		}
		const res = await this.origin(
			new Request(`https://${HOST}${PATH}`, { headers: { cookie: COOKIE, 'og-key': this.key } })
		);
		this.visitor = res.clone();
		const body = await res.text();
		if (res.status >= 500 && c && this.now < c.eu) {
			this.ans = this.answer(200, c.body, null, within);
			return;
		}
		this.ans = this.answer(res.status, body, null, within);
		if (res.status === 404) this.put_copy = null;
		const cc = res.headers.get('cache-control') ?? '';
		const s = /(?:^|[\s,])s-maxage=(\d+)/.exec(cc);
		if (res.status === 200 && s && /public/.test(cc)) {
			const sie = Number(/stale-if-error=(\d+)/.exec(cc)?.[1] ?? 0);
			const fu = this.now + Number(s[1]) / U_SEC;
			this.put_copy = { body, fu, eu: fu + sie / U_SEC };
		}
	}

	/** The design's answer: how the page was served and the version served. */
	answer(status: number, body: string, before: Leaf | null, within: boolean): Ans {
		const v = this.visitor;
		if (v === null) {
			const how = before !== null && this.now < before.fu ? 'fresh' : 'stale';
			return { ...NO_ANS, how, ver: ver_of(body) };
		}
		if (v.status === 404) return { ...NO_ANS, how: 'gone' };
		if (v.status >= 500)
			return status === 200
				? { how: 'sie', ver: ver_of(body), failed: true, oerr: true, within }
				: { ...NO_ANS, how: 'error', oerr: true, within };
		const outcome = v.headers.get(TRACE_HEADER) ?? '';
		if (outcome === 'hit') return { ...NO_ANS, how: 'fresh', ver: ver_of(body) };
		if (outcome === 'stale-swr') return { ...NO_ANS, how: 'stale', ver: ver_of(body) };
		if (outcome === 'stale-sie') return { ...NO_ANS, how: 'sie', ver: ver_of(body), failed: true };
		return { ...NO_ANS, how: 'render', ver: ver_of(body) };
	}

	/** Origin's leaf, as the design's. */
	leaf_state(): Leaf {
		for (const key of this.leaf_keys) {
			const e = this.shared.getNow?.(key) as VaryEntry<PageEntry> | null | undefined;
			if (e?.kind !== 'leaf') continue;
			const v = e.value;
			const l = ends(v.read, v.until, v.fresh.ttl, v.fresh.swr, v.fresh.sie, ver_of(v.body));
			return l.eu > this.now ? l : NO_LEAF;
		}
		return NO_LEAF;
	}

	leaf_age(): string {
		const l = this.leaf_state();
		if (!l.on) return 'none';
		if (this.now < l.fu) return 'fresh';
		if (this.now < l.su) return 'swr';
		return this.now < l.eu ? 'sie' : 'dead';
	}

	/** The edge's copy, as the design's. */
	copy_state(): Leaf {
		const c = this.aging === 'read' ? this.cache_copy() : this.put_state();
		return c.on && c.eu > this.now ? c : NO_LEAF;
	}

	put_state(): Leaf {
		const c = this.put_copy;
		if (c === null) return NO_LEAF;
		return { on: true, r: read_of(c.body), ver: ver_of(c.body), fu: c.fu, su: c.fu, eu: c.eu };
	}

	cache_copy(): Leaf {
		for (const [url, c] of this.cache) {
			if (!url.includes('__og=')) continue;
			const f = parseEdgeCache(c.headers.get('og-edge-cache'));
			if (f === null) continue;
			return ends(f.read, f.until, f.ttl, f.swr, f.sie, ver_of(c.body));
		}
		return NO_LEAF;
	}

	lease(): string {
		const held = [...this.leases.values()];
		return held.length === 0 ? 'free' : held.join('+');
	}
}

let current: Rig | null = null;
const rig_now = (): Rig => {
	if (current === null) throw new Error('the page fresh rig: no rig is walking');
	return current;
};

type Step =
	| { kind: 'req'; p: Process }
	| { kind: 'tick' }
	| { kind: 'mode'; m: string }
	| { kind: 'evict' }
	| { kind: 'refresh_ends'; p: Process }
	| { kind: 'fill_lands' }
	| { kind: 'purges' };

/** The design's step from `s` to `t`. A request is the step that changes only what a request
 *  can; one that leaves the state as it was is a request too (no other step does). */
export function step_of(s: State, t: State): Step {
	if (t.mode !== s.mode) return { kind: 'mode', m: t.mode };
	if (t.ver !== s.ver) return { kind: 'evict' };
	if (s.purge2 !== 0 && t.purge2 === 0) return { kind: 'purges' };
	if (t.now !== s.now) return { kind: 'tick' };
	for (const p of PROCESSES)
		if (t.refresh[p]!.n < s.refresh[p]!.n) return { kind: 'refresh_ends', p };
	if (s.fill.on && !t.fill.on) return { kind: 'fill_lands' };
	// the process whose refresh it started, else one running none: a render on a process whose
	// refresh runs joins it (the design's `Joins`), so the design's own render was another's
	const p =
		PROCESSES.find((x) => t.refresh[x]!.n > s.refresh[x]!.n) ??
		PROCESSES.find((x) => s.refresh[x]!.n === 0) ??
		'p1';
	return { kind: 'req', p };
}

async function apply(rig: Rig, step: Step): Promise<void> {
	switch (step.kind) {
		case 'tick':
			rig.ans = NO_ANS;
			rig.now++;
			vi.setSystemTime(at(rig.now));
			break;
		case 'mode':
			rig.mode = step.m;
			break;
		case 'evict':
			rig.ans = NO_ANS;
			rig.ver = 1;
			rig.purge2 = rig.now + 1;
			await rig.stores.p1.evict({ path: PATH, host: HOST });
			break;
		case 'purges':
			rig.ans = NO_ANS;
			rig.now = rig.purge2;
			rig.purge2 = 0;
			// the second purge's timer, `maxFillMs` after the evict, moves the clock with it
			vi.advanceTimersByTime(U);
			break;
		case 'refresh_ends': {
			const i = rig.gates.findIndex((g) => g.p === step.p);
			const gate = rig.gates.splice(i, 1)[0]!;
			// a refresh that ended past its own freshness is not stored, and core says so: the
			// design's own outcome (`RefreshEnds`), so not a difference, whenever its commit says it
			if (rig.now >= Math.min(gate.r + 1, CHANGE)) rig.outlived_owed++;
			gate.open();
			break;
		}
		case 'fill_lands':
			for (const h of rig.held.splice(0)) h.release();
			await settled(Promise.all(rig.pending.splice(0)), "the edge's puts");
			break;
		case 'req':
			await settled(rig.request(step.p), 'the request');
			break;
	}
	await flush();
}

function differs(rig: Rig, t: State): string | null {
	if (rig.warns.length) return `the code said ${rig.warns[0]!.map(String).join(' ')}`;
	// (an end already past is past, whichever step it passed at: no step reads it again)
	const end = (x: number) => Math.max(x, t.now);
	const same = (a: Leaf, b: Leaf) =>
		a.on === b.on &&
		(!a.on ||
			(a.r === b.r &&
				a.ver === b.ver &&
				end(a.fu) === end(b.fu) &&
				end(a.su) === end(b.su) &&
				end(a.eu) === end(b.eu)));
	const live = (l: Leaf): Leaf => (l.on && l.eu > t.now ? l : NO_LEAF);
	const leaf = rig.leaf_state();
	if (!same(leaf, live(t.leaf)))
		return `origin's leaf is ${JSON.stringify(leaf)}, the design's ${JSON.stringify(live(t.leaf))}`;
	const copy = rig.copy_state();
	if (!same(copy, live(t.copy)))
		return `the edge's copy is ${JSON.stringify(copy)}, the design's ${JSON.stringify(live(t.copy))}`;
	for (const p of PROCESSES) {
		const mine = rig.gates.filter((g) => g.p === p);
		const r = t.refresh[p]!;
		const first = mine[0];
		if (mine.length !== r.n || (first !== undefined && (first.r !== r.r || first.ver !== r.ver)))
			return `${p} runs ${mine.length} refreshes (the first ${JSON.stringify(first ? { r: first.r, ver: first.ver } : null)}), the design's ${JSON.stringify(r)}`;
	}
	if (rig.lease() !== t.lease)
		return `the region's lease is ${rig.lease()}, the design's ${t.lease}`;
	const t0 = rig.held[rig.held.length - 1]?.t0;
	if ((t0 !== undefined) !== t.fill.on || (t.fill.on && t0 !== t.fill.t0))
		return `the edge's refreshes out: ${JSON.stringify(rig.held.map((h) => h.t0))}, the design's ${JSON.stringify(t.fill)}`;
	if (rig.purge2 !== t.purge2)
		return `the second purge is owed at ${rig.purge2}, the design's ${t.purge2}`;
	const a = rig.ans;
	const b = t.ans;
	const ver_shown = !['none', 'error', 'gone'].includes(b.how);
	if (
		a.how !== b.how ||
		(ver_shown && a.ver !== b.ver) ||
		a.failed !== b.failed ||
		a.oerr !== b.oerr ||
		(b.oerr && a.within !== b.within)
	)
		return `the answer was ${JSON.stringify(a)}, the design's ${JSON.stringify(b)}`;
	return null;
}

/** What still differs from `t` once the code had its time: a real second at most (work a step
 *  left running, its own promise settled), and none when nothing differs. Not `OFF_LOOP_MS`: a
 *  planted bug differs for good, and each one the rig tells apart would spend it all. */
async function settles_to(rig: Rig, t: State): Promise<string | null> {
	let d = differs(rig, t);
	const until = process.hrtime.bigint() + 1_000_000_000n;
	while (d !== null && process.hrtime.bigint() < until) {
		await flush();
		d = differs(rig, t);
	}
	return d;
}

async function walk_one(plan: Plan, path: number[]): Promise<string | null> {
	const first = plan.states[path[0]!]!;
	const rig = new Rig(first.swr, first.aging);
	current = rig;
	const said = (...a: unknown[]) => rig.say(a);
	const warn = vi.spyOn(console, 'warn').mockImplementation(said);
	const error = vi.spyOn(console, 'error').mockImplementation(said);
	const log = vi.spyOn(console, 'log').mockImplementation(() => {});
	try {
		await rig.start();
		const d0 = differs(rig, first);
		if (d0 !== null) return `at the start: ${d0}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			const waited = await apply(rig, step).then(
				() => null,
				(e: unknown) => {
					if (e instanceof Waited) return e.message;
					throw e;
				}
			);
			const d = waited ?? (await settles_to(rig, t));
			if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
		}
		return null;
	} finally {
		for (const g of rig.gates.splice(0)) g.open();
		for (const h of rig.held.splice(0)) h.release();
		await flush();
		vi.advanceTimersByTime(10 * U);
		await flush();
		rig.close();
		// the memory backends have no end of their own: what timers they left die with the walk
		vi.clearAllTimers();
		warn.mockRestore();
		error.mockRestore();
		log.mockRestore();
		current = null;
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	try {
		for (const path of plan.walks) {
			const d = await walk_one(plan, path);
			if (d === null) continue;
			const s0 = plan.states[path[0]!]!;
			const steps = path
				.slice(1)
				.map(
					(x, i) =>
						`  ${i + 1}. ${JSON.stringify(step_of(plan.states[path[i]!]!, plan.states[x]!))}`
				);
			out.push([d, `the walk (swr ${s0.swr}, aging ${s0.aging}):`, ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

export function rig_setup(): void {
	vi.stubGlobal('caches', {
		default: {
			match: async (url: string | Request) =>
				rig_now().cache_match(typeof url === 'string' ? url : url.url),
			put: async (url: string | Request, res: Response) =>
				rig_now().cache_put(typeof url === 'string' ? url : url.url, res),
			delete: async (url: string | Request) =>
				rig_now().cache.delete(typeof url === 'string' ? url : url.url)
		}
	});
	vi.stubGlobal('fetch', async (input: Request) => {
		const r = rig_now();
		if (input.headers.get('x-ogygia-purpose') !== 'warm') {
			const res = await r.origin(input);
			r.visitor = res.clone();
			return res;
		}
		// the edge's own refresh: out from its start (origin's answer to it may still be hashing
		// when the request that started it ends), and its answer lands at FillLands
		const t0 = r.now;
		const lands = new Promise<void>((release) => r.held.push({ t0, release }));
		const res = await r.origin(input);
		await lands;
		return res;
	});
	vi.useFakeTimers({
		toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
	vi.unstubAllGlobals();
}

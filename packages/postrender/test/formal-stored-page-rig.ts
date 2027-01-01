/**
 * THE STORED PAGE RIG (internal/notes/FORMAL.md, "Rigs"): the page store's lookup and write
 * (`postrender()`'s `page` and `response`, packages/postrender/src/postrender.ts) over core's vary
 * store (packages/core/src/server/vary-store.ts, its commit's body in vary-commit.ts), through
 * core's real handle (test/harness.ts), driven along every step of the design StoredPage
 * (internal/formal/designs/StoredPage.tla) and compared with the design after each step.
 *
 * Each walk makes a fresh page store over a backend of the rig's own, which holds every call it
 * gets for the page and lands and answers it at the design's step: a walk's read of the root is
 * sent as the GET comes (or as a joiner walks again) and lands at the design's `GetLands`, where,
 * with a node there, it answers at once and the leaf's read it sends lands with it; the walk's
 * last read answers at `GetAnswers`. A commit's read of the root answers as it is sent (the
 * design's `Respond`); its puts land together (`Lands`) and answer together (`PutAnswers`); its
 * evict again lands and answers at the design's steps, and the second one, once its puts all
 * settled, runs whole as the first answers (`ReAnswers`). The clear is the page store's
 * `evict({ path })`, its backend evict held for `ClearLands` and `ClearAnswers`. `meta` (the
 * deploy check's marker) answers at once. A put lands under the memory backend's own rule
 * (`may_replace`: `ifOlderThan` against the entry's `written`).
 *
 * The page reads one vary, `v:f` (a cookie its owner recomputes), with the values "a" and "b".
 * Each request's render waits on a gate the design's `Respond` (or, rendering alone, `AloneEnds`)
 * opens, and renders the version the clears started so far make. The clock moves a second each
 * step, so a render that began after a write is told apart from one that began before it.
 *
 * After each step it compares, as the design has them: the backend's node and each value's leaf
 * (its version and value), each request (walking with its read sent or landed, waiting on a
 * flight, rendering and the version it renders, its puts or its evict again out, answered), what
 * each answered request got (the version, and whether it is of its own value), the tickets that
 * run, the flights out, the evicts that run, the clear's evict and whether it answered, and that
 * nothing was said. A request's answer leaves as its render ends, before its commit: the design
 * hands it over at the ticket's end, the same version, so a request whose commit is out is
 * compared as answered. The flights are counted, not keyed: a joiner told what was stored walks
 * again from the stored node, where the design walks from the root, and at two requests nobody can
 * join the flight that key opens.
 */
import { vi } from 'vitest';
import { try_get_request_store } from '@sveltejs/kit/internal/server';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import type { VaryEntry, VaryOwner, Walk } from '../../core/src/plugin/vary.ts';
import { app_stores } from '../../core/src/server/app-stores.ts';
import { unobserved } from '../../core/src/server/read-trace.ts';
import { vary_key } from '../../core/src/server/vary-key.ts';
import type { CoreVaryStore } from '../../core/src/server/vary-store.ts';
import { may_replace } from '../src/backends/memory.ts';
import { resourceKey } from '../src/edge/key.ts';
import {
	INTERNALS,
	postrender,
	STORE_NAME,
	type Internals,
	type Postrender
} from '../src/postrender.ts';
import type { Backend, PageEntry } from '../src/types.ts';
import { app, html_page, type App } from './harness.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'StoredPage';

const HOST = 'app.test';
const PATH = '/p';
const VARY = 'v:f';
const T0 = Date.UTC(2026, 0, 1);
const NONE = -1;
const RES = { kind: 'page' as const, id: resourceKey(PATH, new URLSearchParams()), host: HOST };
const KEYS = ['root', 'a', 'b'] as const;
type K = (typeof KEYS)[number];
const WALK: Record<K, Walk> = { root: [], a: [[VARY, 'a']], b: [[VARY, 'b']] };
const KEY_OF: Record<K, string> = {
	root: vary_key(RES, WALK.root),
	a: vary_key(RES, WALK.a),
	b: vary_key(RES, WALK.b)
};
const K_OF = new Map<string, K>(KEYS.map((k) => [KEY_OF[k], k]));
/** Which request a request is, by a header nothing reads but the rig. */
const WHO = 'x-rig-request';
const BODY_RE = /data-v="(\d+)" data-f="(\w)"/;

type State = {
	ph: string[];
	call: string[];
	vec: string[];
	ep: number[];
	got: number[];
	gv: boolean[];
	fl: Record<K, number>;
	node: boolean;
	leaf: Record<'a' | 'b', number>;
	epoch: number;
	cleared: number;
	cph: string;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

/** The page's one vary: the cookie `f`. */
const OWNER: VaryOwner = {
	prefix: 'v:',
	cookies: ['f'],
	recompute: (request) => /(?:^|;\s*)f=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1]
};

type Stored = { entry: VaryEntry<PageEntry>; o: { id: string; tags: readonly string[] } };
type BackendSel = Parameters<Backend['evict']>[0];

/** A backend call the rig holds. `who`: the request it is of (0: the clear, outside a request). */
type Held =
	| {
			kind: 'get';
			who: number;
			key: string;
			landed: boolean;
			snap: VaryEntry<PageEntry> | null;
			answer: (e: VaryEntry<PageEntry> | null) => void;
	  }
	| {
			kind: 'put';
			who: number;
			key: string;
			entry: VaryEntry<PageEntry>;
			o: Parameters<Backend['put']>[2];
			landed: boolean;
			wrote: boolean;
			answer: (wrote: boolean) => void;
	  }
	| {
			kind: 'evict';
			who: number;
			sel: BackendSel;
			landed: boolean;
			ids: readonly string[];
			answer: (ids: readonly string[]) => void;
	  };

/** What the code does with a call as it is sent: hold it; answer a commit's read at once; run the
 *  second evict again whole. */
type Phase = 'hold' | 'commit' | 'again';

/** A render waiting on its gate. */
type Gate = { readonly ver: number; open(): void };

/** One request of the rig's: what it was answered (its version and value), once answered. */
type Req = { readonly vec: string; res: { ver: number; f: string } | null; failed: unknown };

const flush = async (): Promise<void> => {
	for (let i = 0; i < 8; i++) {
		vi.advanceTimersByTime(0);
		await new Promise<void>((r) => setImmediate(r));
	}
};

const who_now = (): number => {
	const request = (try_get_request_store()?.event as { request?: Request } | undefined)?.request;
	if (request === undefined) return 0;
	return Number(unobserved(() => request.headers.get(WHO)) ?? 0);
};

class Rig {
	now = 0;
	phase: Phase = 'hold';
	/** Clears started, and answered. */
	clears = 0;
	cleared = 0;
	readonly entries = new Map<string, Stored>();
	readonly metas = new Map<string, string>();
	held: Held[] = [];
	readonly gates = new Map<number, Gate>();
	readonly reqs = new Map<number, Req>();
	readonly warns: unknown[][] = [];
	readonly pr: Postrender;
	readonly app: App;
	closing = false;

	constructor() {
		this.pr = postrender({
			backend: this.backend(),
			header: true,
			fresh: { ttl: 3600, swr: 0, sie: 0 }
		});
		this.app = app({ postrender: this.pr, vary: { owners: [ownerHandle(OWNER)] } }, (event) =>
			this.render(event.request)
		);
	}

	store(): CoreVaryStore<PageEntry> | null {
		return (app_stores().named(STORE_NAME) as CoreVaryStore<PageEntry> | undefined) ?? null;
	}

	evict_now(sel: BackendSel): string[] {
		const ids = new Set<string>();
		for (const [key, s] of this.entries) {
			const hit =
				'ids' in sel
					? sel.ids.includes(s.o.id)
					: 'idPrefix' in sel
						? s.o.id.startsWith(sel.idPrefix)
						: sel.tags.some((t) => s.o.tags.includes(t));
			if (hit) {
				this.entries.delete(key);
				ids.add(s.o.id);
			}
		}
		return [...ids];
	}

	backend(): Backend {
		return {
			name: 'rig',
			caps: {
				ttl: 'on-read',
				atomicCompare: true,
				consistency: 'strong',
				lagMs: 0,
				maxValueBytes: 1 << 20,
				shared: false
			},
			meta: {
				get: async (key) => this.metas.get(key) ?? null,
				put: async (key, value) => {
					this.metas.set(key, value);
					return true;
				},
				delete: async (key) => this.metas.delete(key)
			},
			get: (key) => {
				const now = this.entries.get(key)?.entry ?? null;
				if (this.phase === 'commit' || this.closing) return Promise.resolve(now);
				const who = who_now();
				return new Promise((answer) =>
					this.held.push({ kind: 'get', who, key, landed: false, snap: null, answer })
				);
			},
			put: (key, entry, o) => {
				if (this.closing) return Promise.resolve(false);
				const who = who_now();
				return new Promise<boolean>((answer) =>
					this.held.push({ kind: 'put', who, key, entry, o, landed: false, wrote: false, answer })
				);
			},
			evict: (sel) => {
				if (this.phase === 'again' || this.closing) return Promise.resolve(this.evict_now(sel));
				const who = who_now();
				return new Promise((answer) =>
					this.held.push({ kind: 'evict', who, sel, landed: false, ids: [], answer })
				);
			}
		};
	}

	/** The rig's page: the version the clears started so far make, and the request's value. */
	render(request: Request): Promise<Response> {
		const r = Number(unobserved(() => request.headers.get(WHO)));
		const vec = this.reqs.get(r)!.vec;
		facts_of(request).reads.vary(VARY, vec);
		const ver = this.clears;
		return new Promise<Response>((done) => {
			this.gates.set(r, {
				ver,
				open: () => done(html_page(`<p data-v="${ver}" data-f="${vec}">page</p>`))
			});
		});
	}

	/** Request r comes, with its value of f. */
	ask(r: number, vec: string): void {
		const req: Req = { vec, res: null, failed: null };
		this.reqs.set(r, req);
		this.app
			.serve(PATH, { headers: { cookie: `f=${vec}`, [WHO]: String(r) } })
			.then(({ body }) => {
				const m = BODY_RE.exec(body);
				req.res = { ver: m === null ? NONE : Number(m[1]), f: m?.[2] ?? '?' };
			})
			.catch((error: unknown) => {
				req.failed = error;
			});
	}

	take<H extends Held['kind']>(
		kind: H,
		test: (h: Extract<Held, { kind: H }>) => boolean
	): Extract<Held, { kind: H }> {
		const i = this.held.findIndex((h) => h.kind === kind && test(h as Extract<Held, { kind: H }>));
		if (i < 0) throw new Error(`the code has no ${kind} call out for this step`);
		return this.held.splice(i, 1)[0] as Extract<Held, { kind: H }>;
	}

	find<H extends Held['kind']>(
		kind: H,
		test: (h: Extract<Held, { kind: H }>) => boolean
	): Extract<Held, { kind: H }>[] {
		return this.held.filter(
			(h): h is Extract<Held, { kind: H }> =>
				h.kind === kind && test(h as Extract<Held, { kind: H }>)
		);
	}

	/** Lets every gate and call go, and ends the store. */
	async close(): Promise<void> {
		this.closing = true;
		for (const g of this.gates.values()) g.open();
		this.gates.clear();
		for (const h of this.held.splice(0))
			if (h.kind === 'get') h.answer(null);
			else if (h.kind === 'put') h.answer(false);
			else h.answer([]);
		await flush();
		await flush();
		(this.pr as unknown as { [INTERNALS]: Internals })[INTERNALS].close();
		await flush();
	}
}

type Step =
	| { kind: 'get'; r: number; vec: string }
	| { kind: 'clear' | 'clear_lands' | 'clear_answers' }
	| {
			kind: 'lands' | 'answers' | 'respond' | 'alone' | 'put_lands' | 'put_answers' | 're_answers';
			r: number;
	  };

/** The design's step from s to t, by the one it is of. */
function step_of(s: State, t: State): Step {
	if (t.epoch !== s.epoch) return { kind: 'clear' };
	if (s.cph === 'sent' && t.cph === 'landed') return { kind: 'clear_lands' };
	if (s.cph === 'landed' && t.cph === 'idle') return { kind: 'clear_answers' };
	for (let i = 0; i < s.ph.length; i++) {
		const r = i + 1;
		const [ph, call] = [s.ph[i]!, s.call[i]!];
		if (ph === 'idle' && t.ph[i] === 'get') return { kind: 'get', r, vec: t.vec[i]! };
		if (ph === 'get' && call === 'sent' && t.call[i] === 'landed') return { kind: 'lands', r };
		if (ph === 'get' && call === 'landed' && t.call[i] === 'none') return { kind: 'answers', r };
		if (ph === 'render' && t.ph[i] !== 'render') return { kind: 'respond', r };
		if (ph === 'alone' && t.ph[i] === 'done') return { kind: 'alone', r };
		if ((ph === 'put' || ph === 're') && call === 'sent' && t.call[i] === 'landed')
			return { kind: 'put_lands', r };
		if (ph === 'put' && call === 'landed' && t.ph[i] !== 'put') return { kind: 'put_answers', r };
		if (ph === 're' && call === 'landed' && t.ph[i] === 'done') return { kind: 're_answers', r };
	}
	throw new Error('a step the rig cannot name');
}

async function take(rig: Rig, step: Step, s: State): Promise<void> {
	switch (step.kind) {
		case 'get':
			return rig.ask(step.r, step.vec);
		case 'clear':
			rig.clears++;
			void rig.pr.evict({ path: PATH, host: HOST }).then(() => {
				rig.cleared++;
			});
			return;
		case 'clear_lands': {
			const [h] = rig.find('evict', (x) => x.who === 0 && !x.landed);
			if (h === undefined) throw new Error("the clear's evict is not out");
			h.ids = rig.evict_now(h.sel);
			h.landed = true;
			return;
		}
		case 'clear_answers': {
			const h = rig.take('evict', (x) => x.who === 0 && x.landed);
			return h.answer(h.ids);
		}
		case 'lands': {
			const [h] = rig.find('get', (x) => x.who === step.r && !x.landed);
			if (h === undefined) throw new Error(`request ${step.r} has no read out`);
			const root = rig.entries.get(KEY_OF.root)?.entry ?? null;
			if (h.key === KEY_OF.root && root !== null) {
				// the root names f: it answers now, and the leaf's read it sends lands with it
				rig.held.splice(rig.held.indexOf(h), 1);
				h.answer(root);
				for (let i = 0; i < 40 && rig.find('get', (x) => x.who === step.r).length === 0; i++)
					await flush();
				const [leaf] = rig.find('get', (x) => x.who === step.r && !x.landed);
				if (leaf === undefined)
					throw new Error(`request ${step.r} read the node and sent no read of its leaf`);
				leaf.snap = rig.entries.get(leaf.key)?.entry ?? null;
				leaf.landed = true;
				return;
			}
			h.snap = rig.entries.get(h.key)?.entry ?? null;
			h.landed = true;
			return;
		}
		case 'answers': {
			const h = rig.take('get', (x) => x.who === step.r && x.landed);
			return h.answer(h.snap);
		}
		case 'respond':
		case 'alone': {
			const g = rig.gates.get(step.r);
			if (g === undefined) throw new Error(`request ${step.r} is not rendering`);
			rig.gates.delete(step.r);
			if (step.kind === 'respond') rig.phase = 'commit';
			return g.open();
		}
		case 'put_lands': {
			if (s.ph[step.r - 1] === 're') {
				const [h] = rig.find('evict', (x) => x.who === step.r && !x.landed);
				if (h === undefined) throw new Error(`request ${step.r} has no evict again out`);
				h.ids = rig.evict_now(h.sel);
				h.landed = true;
				return;
			}
			const puts = rig.find('put', (x) => x.who === step.r && !x.landed);
			if (puts.length === 0) throw new Error(`request ${step.r} has no put out`);
			for (const h of puts) {
				const old = rig.entries.get(h.key)?.entry;
				h.wrote = may_replace(old, h.entry, h.o.ifOlderThan);
				if (h.wrote) rig.entries.set(h.key, { entry: h.entry, o: h.o });
				h.landed = true;
			}
			return;
		}
		case 'put_answers': {
			const puts = rig.find('put', (x) => x.who === step.r && x.landed);
			if (puts.length === 0) throw new Error(`request ${step.r} has no put landed`);
			rig.held = rig.held.filter((h) => !puts.includes(h as never));
			for (const h of puts) h.answer(h.wrote);
			return;
		}
		case 're_answers': {
			const h = rig.take('evict', (x) => x.who === step.r && x.landed);
			rig.phase = 'again';
			return h.answer(h.ids);
		}
	}
}

/** A leaf's version and value, from the page it holds. */
function page_of(e: VaryEntry<PageEntry> | undefined): { ver: number; f: string } | null {
	if (e === undefined || e.kind !== 'leaf') return null;
	const m = BODY_RE.exec(e.value.body);
	return { ver: m === null ? NONE : Number(m[1]), f: m?.[2] ?? '?' };
}

/** What differs between the code and the design's state t, or null. */
function differs(rig: Rig, t: State): string | null {
	if (rig.warns.length > 0) return `the code said ${rig.warns[0]!.map(String).join(' ')}`;
	const root = rig.entries.get(KEY_OF.root)?.entry;
	if (root !== undefined && root.kind !== 'node') return 'the root holds a leaf';
	if ((root !== undefined) !== t.node)
		return `the backend holds ${root ? 'a' : 'no'} node; the design, ${t.node ? 'one' : 'none'}`;
	for (const v of ['a', 'b'] as const) {
		const p = page_of(rig.entries.get(KEY_OF[v])?.entry);
		const want = t.leaf[v];
		if ((p?.ver ?? NONE) !== want || (p !== null && p.f !== v))
			return `the leaf of ${v} holds ${JSON.stringify(p)}; the design's, version ${want}`;
	}
	for (const k of rig.entries.keys())
		if (!K_OF.has(k)) return `the backend holds an entry at a key the page has none at: ${k}`;
	for (let i = 0; i < t.ph.length; i++) {
		const r = i + 1;
		const ph = t.ph[i]!;
		const call = t.call[i]!;
		const x = rig.reqs.get(r);
		if (ph === 'idle') {
			if (x !== undefined) return `request ${r} came; the design's has not`;
			continue;
		}
		if (x === undefined) return `request ${r} never came`;
		if (x.failed !== null) return `request ${r} failed: ${String(x.failed)}`;
		const gets = rig.find('get', (h) => h.who === r);
		const puts = rig.find('put', (h) => h.who === r);
		const evicts = rig.find('evict', (h) => h.who === r);
		const gate = rig.gates.get(r);
		const answered = x.res !== null;
		const have = `answered ${answered}, rendering ${gate !== undefined}, reads ${JSON.stringify(gets.map((h) => [K_OF.get(h.key), h.landed]))}, puts ${JSON.stringify(puts.map((h) => [K_OF.get(h.key), h.landed]))}, evicts ${JSON.stringify(evicts.map((h) => h.landed))}`;
		const want_answered = ['put', 're', 'done'].includes(ph);
		const want_gate = ph === 'render' || ph === 'alone';
		const landed = call === 'landed';
		const ok =
			answered === want_answered &&
			(gate !== undefined) === want_gate &&
			(ph === 'get' ? gets.length === 1 && gets[0]!.landed === landed : gets.length === 0) &&
			(ph === 'put'
				? puts.length > 0 && puts.every((h) => h.landed === landed)
				: puts.length === 0) &&
			(ph === 're' ? evicts.length === 1 && evicts[0]!.landed === landed : evicts.length === 0);
		if (!ok) return `request ${r}: ${have}; the design's is at ${ph} (its call ${call})`;
		if (gate !== undefined && gate.ver !== t.ep[i])
			return `request ${r} renders version ${gate.ver}; the design's, ${t.ep[i]}`;
		if (answered) {
			const ver = ph === 'done' ? t.got[i]! : t.ep[i]!;
			const own = ph === 'done' ? t.gv[i]! : true;
			if (x.res!.ver !== ver || (x.res!.f === x.vec) !== own)
				return `request ${r} (value ${x.vec}) got ${JSON.stringify(x.res)}; the design's, version ${ver}${own ? ' of its own value' : ' of another value'}`;
		}
	}
	const clears = rig.find('evict', (h) => h.who === 0);
	const want_clear = t.cph === 'idle' ? [] : [t.cph === 'landed'];
	if (JSON.stringify(clears.map((h) => h.landed)) !== JSON.stringify(want_clear))
		return `the clear's evicts out: ${JSON.stringify(clears.map((h) => h.landed))}; the design's, ${t.cph}`;
	if (rig.cleared !== t.cleared) return `${rig.cleared} clears answered; the design, ${t.cleared}`;
	const store = rig.store();
	const tickets = KEYS.reduce((n, k) => n + (store?.running(RES, WALK[k]) ?? 0), 0);
	const want_tickets = t.ph.filter((p) => ['render', 'put', 're'].includes(p)).length;
	if (tickets !== want_tickets) return `${tickets} tickets run; the design's, ${want_tickets}`;
	const flights = KEYS.filter((k) => store?.flying(RES, WALK[k]) ?? false).length;
	const want_flights = KEYS.filter((k) => t.fl[k] !== 0).length;
	if (flights !== want_flights) return `${flights} flights are out; the design's, ${want_flights}`;
	const evicts = store?.evicts_running() ?? 0;
	const want_evicts = (t.cph === 'idle' ? 0 : 1) + t.ph.filter((p) => p === 're').length;
	if (evicts !== want_evicts) return `${evicts} evicts run; the design's, ${want_evicts}`;
	return null;
}

/** Runs step `step` to t and waits for the code to settle where the design is: it matches t on
 *  three flushes in a row, or what still differs once it had its time (120 flushes and a real
 *  second: a response's hashing runs off the event loop, slower on a loaded machine). */
async function run_step(rig: Rig, step: Step, s: State, t: State): Promise<string | null> {
	rig.now++;
	vi.setSystemTime(T0 + rig.now * 1000);
	try {
		await take(rig, step, s);
		let same = 0;
		let d: string | null = null;
		const until = performance.now() + 1000;
		for (let i = 0; same < 3 && (i < 120 || performance.now() < until); i++) {
			await flush();
			d = differs(rig, t);
			same = d === null ? same + 1 : 0;
		}
		return d;
	} finally {
		rig.phase = 'hold';
	}
}

/** Walks `path` of `plan` with a new page store; what differed, or null. */
async function walk(plan: Plan, path: number[]): Promise<string | null> {
	const rig = new Rig();
	const said = (...a: unknown[]) => void rig.warns.push(a);
	const warn = vi.spyOn(console, 'warn').mockImplementation(said);
	const error = vi.spyOn(console, 'error').mockImplementation(said);
	try {
		vi.setSystemTime(T0);
		const at_start = differs(rig, plan.states[path[0]!]!);
		if (at_start) return `at the start: ${at_start}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			let step: Step | null = null;
			try {
				step = step_of(s, t);
				const d = await run_step(rig, step, s, t);
				if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
			} catch (error) {
				return `step ${i}, ${JSON.stringify(step)}: ${(error as Error).message}`;
			}
		}
		return null;
	} finally {
		rig.warns.length = 0;
		await rig.close();
		warn.mockRestore();
		error.mockRestore();
	}
}

const describe_step = (s: State, t: State): string => {
	try {
		return JSON.stringify(step_of(s, t));
	} catch {
		return 'a step the rig cannot name';
	}
};

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = performance.now();
	try {
		for (const path of plan.walks) {
			const d = await walk(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map((x, i) => `  ${i + 1}. ${describe_step(plan.states[path[i]!]!, plan.states[x]!)}`);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const sec = ((performance.now() - t0) / 1000).toFixed(1);
		process.stdout.write(
			`formal rig ${NAME}: ${plan.states.length} states, ${plan.walks.length} walks, ${steps} steps, ${sec} s\n`
		);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

export function rig_setup(): void {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
}

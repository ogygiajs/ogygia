/**
 * THE EDGE WALK RIG (internal/notes/FORMAL.md, "Rigs"): the edge walk and origin's side of it
 * driven along every step of the design EdgeWalk (internal/formal/designs/EdgeWalk.tla), comparing
 * the copies the edge keeps, the node it holds, the answer in flight, the purges that landed, what
 * a public answer's key failed to prove, whether origin acted on a client's `og-` header, whether a
 * cache in front of origin kept a keyed page by URL, and a visitor's trips with the design's state
 * after each step.
 *
 * Real code: the Cloudflare half end to end (below), and through it the inbound strip, the walk
 * (its node reads through `readNodeAnswer`), the mint, the key (`edgeKey`, `boundKey`), egress
 * and `learn`; origin's side (`read_edge_headers`, `prove_key`, `node_answer`, `chain_header`, `keyed_vary`,
 * read back with `parseChain`), the resource tag, and the purges (`evict_then_purge` over a real
 * `purger`, its second send `settledMs` later on the fake clock).
 *
 * Stand-ins, said here: core's verdict is a faithful stand-in (public exactly when `prove_key`
 * proves the key, on a connection whose edge proof held: `read_edge_headers` gives no key
 * otherwise), and so is origin's render and its vary tree (the page reads `v`, a program keyed on
 * the visitor's `og-vid`, minted at the edge for a first visit, then `w`, a cookie no visitor
 * sends). A request through the edge runs the real Cloudflare half (`cloudflare().fetch`): its
 * strip, walk, mint, key, forward, egress, and what it keeps of an answer (the leaf put without
 * `Set-Cookie`, the nodes `og-chain` teaches), over a Cache API that is the emulator's contract:
 * one map of objects by key (node answers under `n.` keys, pages under `l.` keys), purged by tag,
 * and a cache in front of origin that keys by URL unless `Vary` names `og-key`. The page key and
 * the node keys share that one map, so only the key grammar (`l.` and `n.`) keeps them apart. The
 * node the edge reads is the design's: x1 and x2 are the chains origin's program before and after
 * the deploy teaches; forged claims the current hash with a flipped program; route is a CloudFront
 * route node, the current program's `v` and then the leaf (published per build, so the deploy
 * republishes it); none reads each node from origin's node answer. Which node the half learned is
 * read from the root node it puts. An answer in flight is the visitor's response not yet read to
 * its end: the half keeps what it learned only then (its `waitUntil`).
 */
import { vi } from 'vitest';
import { cloudflare } from '../src/edge/cloudflare-half.ts';
import { parseKey } from '../src/edge/key.ts';
import type { EdgeNode, EdgeNodeSource, Interpreter, NodeRead } from '../src/edge/walk.ts';
import {
	member_hash,
	parseChain,
	readNodeAnswer,
	serializeBypass,
	serializeEdgeCache,
	serializeMember
} from '../src/edge/wire.ts';
import { base64url } from '../src/hash.ts';
import {
	chain_header,
	keyed_vary,
	node_answer,
	prove_key,
	read_edge_headers,
	type OriginNode
} from '../src/origin-edge.ts';
import { evict_then_purge, purger, type Purger } from '../src/purge.ts';
import { resource_tag } from '../src/tags.ts';
import type { BackendCaps, EdgeTarget } from '../src/types.ts';

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
	await import('../../../internal/formal/src/rigs.ts');

export const NAME = 'EdgeWalk';

type Copy = { kv: string; kx: number; v: string; x: number; ver: number; kind: string };
type Fill = {
	on: boolean;
	store: boolean;
	kv: string;
	kx: number;
	v: string;
	x: number;
	ver: number;
	at: string;
	teach: number;
	mint: boolean;
};
type State = {
	h: number;
	node: string;
	edge: Record<string, Copy>;
	fill: Fill;
	ev: string;
	purged: number;
	seek: string;
	seeker: string;
	trips: number;
	bad: string[];
	honoured: boolean;
	urlkeyed: boolean;
	cookied: boolean;
	persisted: boolean;
};
export type Plan = { states: State[]; walks: number[][]; sizes: Readonly<Record<string, string>> };

const HOST = 'example.com';
const PATH = '/p';
const URL_OF = `https://${HOST}${PATH}`;
const ORIGIN = 'https://origin.example.com';
const CHOSEN_KEY = 'l.%2Fchosen';
const CHOSEN_RID = 'chosen';
const MAX_FILL_MS = 10;
const LAG_MS = 20;

type Prog = { kind: 'split'; h: number; flip?: boolean };
const val = (h: number, c: string): string => (h === 2 && c === 'b' ? 'B' : 'A');
const other = (v: string): string => (v === 'A' ? 'B' : 'A');
/** A returning visitor's `og-vid`, and the id the edge mints for a first visit (its random bytes
 *  are the visitor's letter, so the program can tell whose it is). */
const VID: Record<string, string> = { a: 'rigvisitora0000', b: 'rigvisitorb0000' };
const MINT: Record<string, string> = {
	a: base64url(new Uint8Array(16).fill(0x61)),
	b: base64url(new Uint8Array(16).fill(0x62))
};
const visitor_of = (id: string): string => (id === VID.b || id === MINT.b ? 'b' : 'a');
const split = (p: Prog, id: string): string => {
	const v = val(p.h, visitor_of(id));
	return p.flip ? other(v) : v;
};
const v_sources = (h: number, flip = false): EdgeNodeSource[] => [
	{
		pure: { kind: 'split', h, ...(flip ? { flip } : {}) },
		key: { cookie: 'og-vid', mint: { days: 400 } }
	}
];
const W_SOURCES: EdgeNodeSource[] = [{ cookie: 'w' }];
const HASH = { 1: member_hash('v', v_sources(1)), 2: member_hash('v', v_sources(2)) } as Record<
	number,
	string
>;
const W_HASH = member_hash('w', W_SOURCES);
const x_of = (hash: string | undefined): number => {
	if (hash === HASH[1]) return 1;
	if (hash === HASH[2]) return 2;
	return 0;
};
const v_node = (h: number, flip = false): EdgeNode => ({
	name: 'v',
	sources: v_sources(h, flip),
	hash: HASH[h]!,
	bypass: []
});
const W_NODE: EdgeNode = { name: 'w', sources: W_SOURCES, hash: W_HASH, bypass: [] };
/** The model's keys, as `[val |-> "A", x |-> 1]`. */
const slot_name = (v: string, x: number): string => `[val |-> "${v}", x |-> ${x}]`;

const PROGRAMS: Readonly<Record<string, Interpreter>> = {
	split: (p, key) => split(p as unknown as Prog, key)
};

/** A node read as the Cache API holds it: the half's own node object (its member, `x` as held). */
function node_object(read: NodeRead): Response | undefined {
	if (read === null) return undefined;
	if (read === 'leaf') return new Response(null, { headers: { 'og-leaf': '1' } });
	const headers = new Headers({
		'og-node': '1',
		'og-vary': serializeMember(read.name, read.sources).replace(/;x="[^"]*"$/, `;x="${read.hash}"`)
	});
	if (read.bypass.length) headers.set('og-bypass', serializeBypass(read.bypass));
	return new Response(null, { headers });
}

const flush = async () => {
	for (let i = 0; i < 8; i++) {
		vi.advanceTimersByTime(0);
		await new Promise<void>((r) => setImmediate(r));
	}
};

type Answer = {
	status: number;
	headers: Headers;
	body: string;
};

class Rig {
	h = 1;
	node = 'none';
	/** The origin store's version a render reads (a replica catches up at LagEnds). */
	ver = 0;
	readonly cdn = new Map<string, { copy: Copy; tags: string[]; cookie: boolean }>();
	fill:
		| { key: string; res: Answer; out: Response; pending: Promise<unknown>[] }
		| { key: null; res: null }
		| null = null;
	readonly half = cloudflare({ origin: ORIGIN, programs: PROGRAMS, maxWalk: 4 });
	/** The visitor whose request is out, and the key and answer origin gave it. */
	asker = 'a';
	calls = 0;
	answered: { key: string | null; res: Answer } | null = null;
	purged = 0;
	seek = 'idle';
	seeker = 'a';
	trips = 0;
	readonly bad = new Set<string>();
	honoured = false;
	urlkeyed = false;
	evicting: PromiseWithResolvers<void> | null = null;
	purges!: Purger;
	readonly warns: unknown[][] = [];

	start(): void {
		const target = {
			name: 'rig-edge',
			caps: {
				maxFillMs: MAX_FILL_MS,
				prefixPurge: false,
				purge: { perCall: 100, perSecond: 1e9, latencyMs: 1 }
			},
			grant: () => ({}),
			purge: async (sel: { tags?: readonly string[] }) => {
				for (const [k, o] of this.cdn)
					if (o.tags.some((t) => sel.tags?.includes(t))) {
						this.cdn.delete(k);
						this.stored.delete(k);
					}
				this.purged++;
			}
		} as unknown as EdgeTarget;
		this.purges = purger({
			edges: [target],
			backend: { caps: { lagMs: LAG_MS } as BackendCaps }
		});
	}

	/** Origin's walk of visitor `c`. */
	origin_walk(c: string) {
		return {
			resource: PATH,
			walk: [
				['v', val(this.h, c)],
				['w', '']
			] as [string, string][],
			hashes: [HASH[this.h]!, W_HASH]
		};
	}

	/** Origin's node answer at a key's depth (its vary tree: `v`, `w`, the leaf). */
	node_answer_at(depth: number) {
		const nodes: (OriginNode | 'leaf')[] = [
			{ name: 'v', sources: v_sources(this.h) },
			{ name: 'w', sources: W_SOURCES },
			'leaf'
		];
		return node_answer(nodes[depth] ?? 'leaf');
	}

	/** The edge's node read at `key`, from the node it holds. */
	read_node(key: string): NodeRead {
		const k = parseKey(key);
		if (k === null || k === 'bypass' || 'hashed' in k) return null;
		const depth = k.walk.length;
		if (this.node === 'none') {
			const a = this.node_answer_at(depth);
			const read = readNodeAnswer(a.status, (n) => a.headers[n]);
			if (depth === 0 && read !== null && read !== 'leaf') this.node = `x${x_of(read.hash)}`;
			// the CDN keeps the node answer under its node key, in the one map pages are kept in
			this.cdn.set(key, {
				copy: { kv: '-', kx: 0, v: '-', x: 0, ver: 0, kind: 'node' },
				tags: [],
				cookie: false
			});
			return read;
		}
		if (depth === 0) {
			if (this.node === 'forged') return { ...v_node(this.h, true), hash: HASH[this.h]! };
			if (this.node === 'route') return v_node(this.h);
			return v_node(this.node === 'x1' ? 1 : 2);
		}
		if (this.node === 'route') return 'leaf';
		return depth === 1 ? W_NODE : 'leaf';
	}

	/** Origin: the stand-in verdict over the real proof. */
	async origin(request: Request, proven: boolean, c: string): Promise<Answer> {
		const e = read_edge_headers((n) => request.headers.get(n), proven);
		if (e.key === CHOSEN_KEY || e.rid === CHOSEN_RID) this.honoured = true;
		this.answered = null;
		const o = this.origin_walk(c);
		const proof = await prove_key(e.key, o);
		const headers = new Headers({ 'content-type': 'text/html' });
		if (proven)
			headers.set(
				'og-chain',
				chain_header(o.resource, o.walk, o.hashes, [
					{ name: 'v', sources: v_sources(this.h) },
					{ name: 'w', sources: W_SOURCES }
				])
			);
		if (proof.ok) {
			headers.set('og-key-granted', e.key!);
			headers.set('og-tags', resource_tag(HOST, PATH));
			headers.set(
				'og-edge-cache',
				serializeEdgeCache({ ttl: 60, swr: 0, sie: 0, until: Infinity, read: Date.now() })
			);
			headers.set('vary', keyed_vary(null));
			headers.set('cache-control', 'public, max-age=60');
			this.note_bad(e.key!, c, proven);
			// the cache in front of origin keys by URL unless Vary names og-key
			if (!/(^|,)\s*og-key\s*(,|$)/i.test(headers.get('vary') ?? '')) this.urlkeyed = true;
		} else headers.set('cache-control', 'private, no-store');
		const res = { status: 200, headers, body: `${val(this.h, c)}|${this.h}|${this.ver}` };
		this.answered = { key: e.key, res };
		return res;
	}

	/** What a granted key failed to prove (the design's Missing). */
	note_bad(key: string, c: string, proven: boolean): void {
		const k = parseKey(key);
		const walk = k && k !== 'bypass' && !('hashed' in k) ? k.walk : [];
		const hashes = k && k !== 'bypass' && !('hashed' in k) ? k.hashes : [];
		if (walk[0]?.[1] !== val(this.h, c)) this.bad.add('value');
		if (hashes[0] !== HASH[this.h]) this.bad.add('hash');
		if (walk.length !== 2) this.bad.add('cover');
		if (!proven) this.bad.add('proof');
	}

	/** A request from visitor `c`: through the edge half, or straight to origin. */
	async ask(c: string, via: string, kind: string): Promise<'hit' | 'forwarded'> {
		const headers = new Headers({
			cookie: kind === 'new' ? `who=${c}` : `who=${c}; og-vid=${VID[c]}`,
			'cf-ray': `rig${c}-ams`
		});
		if (kind === 'chose') {
			headers.set('og-key', CHOSEN_KEY);
			headers.set('og-rid', CHOSEN_RID);
		}
		const request = new Request(URL_OF, { headers });
		if (via === 'direct') {
			await this.origin(request, false, c);
			this.fill = { key: null, res: null };
			return 'forwarded';
		}
		this.asker = c;
		this.calls = 0;
		const pending: Promise<unknown>[] = [];
		// the half mints from the platform's CSPRNG: its bytes here are the visitor's letter
		const mint = vi
			.spyOn(globalThis.crypto, 'getRandomValues')
			.mockImplementation(<T extends ArrayBufferView | null>(a: T): T => {
				if (a instanceof Uint8Array) a.fill(c.charCodeAt(0));
				return a;
			});
		let out: Response;
		try {
			out = await this.half.fetch(request, {}, { waitUntil: (p) => void pending.push(p) });
		} finally {
			mint.mockRestore();
		}
		if (this.calls === 0) {
			await out.text();
			await Promise.all(pending);
			return 'hit';
		}
		const answered = this.answered!;
		this.fill = { key: answered.key ?? '', res: answered.res, out, pending };
		return 'forwarded';
	}

	/** The forwarded answer lands: the visitor's response is read to its end, and the half keeps
	 *  what it learned (its leaf put when granted, the nodes of its `og-chain`). */
	async lands(): Promise<void> {
		const f = this.fill!;
		this.fill = null;
		if (f.key === null) return;
		await f.out.text();
		await Promise.all(f.pending);
	}

	/** The fake origin fetch the half makes: origin over a proved connection. */
	async origin_fetch(request: Request): Promise<Response> {
		this.calls++;
		const a = await this.origin(request, true, this.asker);
		return new Response(a.body, { status: a.status, headers: a.headers });
	}

	/** The Cache API's match: a node read is the design's node; a page is the copy kept. */
	async cache_match(url: string): Promise<Response | undefined> {
		const u = new URL(url);
		if (u.pathname === '/__og/node') return node_object(this.read_node(u.searchParams.get('k')!));
		const o = this.stored.get(u.searchParams.get('__og') ?? '');
		return o ? new Response(o.body, { status: o.status, headers: o.headers }) : undefined;
	}

	readonly stored = new Map<string, { status: number; headers: Headers; body: string }>();

	/** The Cache API's put: a root node teaches the node the edge holds; a page is kept under its
	 *  key, with its tags and whether it carries a `Set-Cookie`. */
	async cache_put(url: string, res: Response): Promise<void> {
		const u = new URL(url);
		if (u.pathname === '/__og/node') {
			const k = parseKey(u.searchParams.get('k')!);
			const read = readNodeAnswer(204, (h) => res.headers.get(h));
			if (k && k !== 'bypass' && !('hashed' in k) && k.walk.length === 0 && read && read !== 'leaf')
				this.node = `x${x_of(read.hash)}`;
			return;
		}
		const key = u.searchParams.get('__og')!;
		const k = parseKey(key);
		const body = await res.text();
		if (!k || k === 'bypass' || 'hashed' in k) return;
		const [v, x, ver] = body.split('|');
		this.stored.set(key, { status: res.status, headers: new Headers(res.headers), body });
		this.cdn.set(key, {
			copy: {
				kv: k.walk[0]?.[1] ?? '-',
				kx: x_of(k.hashes[0]),
				v: v!,
				x: Number(x),
				ver: Number(ver),
				kind: 'leaf'
			},
			tags: (res.headers.get('cache-tag') ?? '').split(',').filter(Boolean),
			cookie: res.headers.has('set-cookie')
		});
	}

	async cache_delete(url: string): Promise<boolean> {
		const key = new URL(url).searchParams.get('__og') ?? '';
		this.stored.delete(key);
		return this.cdn.delete(key);
	}

	/** The answer in flight as the design's `fill`. */
	fill_state(): Fill {
		const none: Fill = {
			on: false,
			store: false,
			kv: '-',
			kx: 0,
			v: '-',
			x: 0,
			ver: 0,
			at: 'none',
			teach: 0,
			mint: false
		};
		if (this.fill === null) return none;
		if (this.fill.key === null) return { ...none, on: true };
		const chain = parseChain(this.fill.res.headers.get('og-chain') ?? '');
		const teach = chain?.nodes[0] ? x_of(chain.nodes[0].node.hash) : 0;
		if (this.fill.res.headers.get('og-key-granted') !== this.fill.key)
			return { ...none, on: true, teach };
		const k = parseKey(this.fill.key);
		const [v, x, ver] = this.fill.res.body.split('|');
		const kk = k && k !== 'bypass' && !('hashed' in k) ? k : null;
		return {
			on: true,
			store: true,
			kv: kk?.walk[0]?.[1] ?? '-',
			kx: x_of(kk?.hashes[0]),
			v: v!,
			x: Number(x),
			ver: Number(ver),
			at: 'none',
			teach,
			mint: false
		};
	}
}

type Step =
	| { kind: 'ask'; c: string; via: string; how: string }
	| { kind: 'deploy' }
	| { kind: 'node'; n: string }
	| { kind: 'change' }
	| { kind: 'seek'; c: string }
	| { kind: 'lands' }
	| { kind: 'evict' }
	| { kind: 'lag' }
	| { kind: 'settled' }
	| { kind: 'retry' }
	| { kind: 'stutter' };

const asking = (s: State): boolean => s.seek === 'asking' || s.seek === 'late';

/** The key the design's edge computes for visitor `c` (to pick which visitor's request it was). */
function edge_slot(s: State, c: string): string | null {
	const learned = s.node === 'none' ? `x${s.h}` : s.node;
	if (learned === 'x1') return slot_name(val(1, c), 1);
	if (learned === 'x2') return slot_name(val(2, c), 2);
	if (learned === 'forged') return slot_name(other(val(s.h, c)), s.h);
	return null;
}

function step_of(s: State, t: State): Step {
	if (JSON.stringify(s) === JSON.stringify(t)) return { kind: 'stutter' };
	if (t.h !== s.h) return { kind: 'deploy' };
	if (t.ev !== s.ev) {
		if (t.ev === 'owed') return { kind: 'change' };
		if (t.ev === 'lag') return { kind: 'evict' };
		if (t.ev === 'settling') return { kind: 'lag' };
		return { kind: 'settled' };
	}
	if (s.fill.on && !t.fill.on) return { kind: 'lands' };
	if (asking(s)) return { kind: 'retry' };
	if (t.seek === 'asking') return { kind: 'seek', c: t.seeker };
	const only_node = JSON.stringify({ ...s, node: '' }) === JSON.stringify({ ...t, node: '' });
	if (only_node && ['none', 'forged', 'route'].includes(t.node)) return { kind: 'node', n: t.node };
	const how = t.fill.mint ? 'new' : 'chose';
	if (t.fill.on) {
		const via = t.fill.teach !== 0 ? 'edge' : 'direct';
		// a visitor whose request through the edge misses (a hit forwards nothing)
		const misses = (x: string): boolean => {
			if (via === 'direct') return true;
			const slot = edge_slot(s, x);
			return slot === null || s.edge[slot]?.kind === 'none';
		};
		let c = ['b', 'a'].find(misses) ?? 'a';
		if (t.fill.store && s.h === 2) c = t.fill.v === 'B' ? 'b' : 'a';
		return { kind: 'ask', c, via, how };
	}
	const c = ['b', 'a'].find((x) => {
		const slot = edge_slot(s, x);
		return slot !== null && s.edge[slot]?.kind !== 'none';
	});
	return { kind: 'ask', c: c ?? 'a', via: 'edge', how };
}

function differs(rig: Rig, t: State): string | null {
	if (rig.warns.length) return `the code said ${String(rig.warns[0]![0])}`;
	const edge: Record<string, Copy> = {};
	for (const name of Object.keys(t.edge))
		edge[name] = { kv: '-', kx: 0, v: '-', x: 0, ver: 0, kind: 'none' };
	for (const [key, o] of rig.cdn) {
		const k = parseKey(key);
		if (o.copy.kind === 'node') {
			// a node answer is a page only where its key is a page key
			if (k && k !== 'bypass' && !('hashed' in k) && k.kind === 'l')
				return `the edge keeps a node answer under the page key ${key}`;
			continue;
		}
		const name = slot_name(o.copy.kv, o.copy.kx);
		if (!(name in edge))
			return `the edge keeps a copy under ${key}, a key the design has no slot for`;
		edge[name] = o.copy;
	}
	for (const name of Object.keys(t.edge)) {
		const a = edge[name]!;
		const b = t.edge[name]!;
		if (
			a.kind !== b.kind ||
			(a.kind !== 'none' &&
				(a.kv !== b.kv || a.kx !== b.kx || a.v !== b.v || a.x !== b.x || a.ver !== b.ver))
		)
			return `the edge keeps ${JSON.stringify(a)} under ${name}, the design's ${JSON.stringify(b)}`;
	}
	if (rig.node !== t.node) return `the edge holds node ${rig.node}, the design's ${t.node}`;
	const f = rig.fill_state();
	for (const k of ['on', 'store', 'kv', 'kx', 'v', 'x', 'ver', 'teach'] as const)
		if (f[k] !== t.fill[k])
			return `the answer in flight has ${k} ${String(f[k])}, the design's ${String(t.fill[k])}`;
	if (rig.purged !== t.purged) return `${rig.purged} purges landed, the design's ${t.purged}`;
	if (rig.seek !== t.seek || rig.trips !== t.trips)
		return `the visitor is ${rig.seek} after ${rig.trips} trips, the design's ${t.seek} after ${t.trips}`;
	const bad = [...rig.bad].sort();
	if (JSON.stringify(bad) !== JSON.stringify([...t.bad].sort()))
		return `a public answer's key failed to prove ${JSON.stringify(bad)}, the design's ${JSON.stringify(t.bad)}`;
	if (rig.honoured !== t.honoured)
		return `origin acted on a client's og- header: ${rig.honoured}, the design's ${t.honoured}`;
	if (rig.urlkeyed !== t.urlkeyed)
		return `a cache in front of origin kept a keyed page by URL: ${rig.urlkeyed}, the design's ${t.urlkeyed}`;
	const cookied = [...rig.cdn.values()].some((o) => o.cookie);
	if (cookied !== t.cookied)
		return `a copy carries a Set-Cookie: ${cookied}, the design's ${t.cookied}`;
	if (t.persisted) return 'origin persisted nothing for a minted id, the design did';
	return null;
}

async function apply(rig: Rig, step: Step): Promise<void> {
	switch (step.kind) {
		case 'stutter':
			return;
		case 'deploy':
			rig.h = 2;
			break;
		case 'node':
			rig.node = step.n;
			for (const key of rig.cdn.keys()) if (key.startsWith('n.')) rig.cdn.delete(key);
			break;
		case 'change':
			rig.evicting = Promise.withResolvers<void>();
			void evict_then_purge(() => rig.evicting!.promise, rig.purges, { path: PATH, hosts: [HOST] });
			break;
		case 'evict':
			rig.evicting!.resolve();
			break;
		case 'lag':
			vi.advanceTimersByTime(LAG_MS);
			rig.ver = 1;
			break;
		case 'settled':
			vi.advanceTimersByTime(MAX_FILL_MS);
			break;
		case 'seek':
			rig.seek = 'asking';
			rig.seeker = step.c;
			rig.trips = 0;
			break;
		case 'ask':
			await rig.ask(step.c, step.via, step.how);
			break;
		case 'lands':
			await rig.lands();
			break;
		case 'retry': {
			const got = await rig.ask(rig.seeker, 'edge', 'plain');
			if (got === 'hit') {
				rig.seek = rig.seek === 'late' ? 'slow' : 'hit';
				rig.trips = 0;
			} else {
				if (rig.trips === 2) rig.seek = 'late';
				else rig.trips++;
				await rig.lands();
			}
			break;
		}
	}
	await flush();
}

/** The rig walking now: the Worker's globals (its Cache API and its fetch) answer for it. */
let current: Rig | null = null;

async function walk_one(plan: Plan, path: number[]): Promise<string | null> {
	const rig = new Rig();
	current = rig;
	const said = (...a: unknown[]) => {
		rig.warns.push(a);
	};
	const warn = vi.spyOn(console, 'warn').mockImplementation(said);
	const error = vi.spyOn(console, 'error').mockImplementation(said);
	// the half's log records, one per request
	const log = vi.spyOn(console, 'log').mockImplementation(() => {});
	try {
		rig.start();
		const first = plan.states[path[0]!]!;
		const at_start = differs(rig, first);
		if (at_start) return `at the start: ${at_start}`;
		for (let i = 1; i < path.length; i++) {
			const s = plan.states[path[i - 1]!]!;
			const t = plan.states[path[i]!]!;
			const step = step_of(s, t);
			await apply(rig, step);
			const d = differs(rig, t);
			if (d !== null) return `step ${i}, ${JSON.stringify(step)}: ${d}`;
		}
		return null;
	} finally {
		warn.mockRestore();
		error.mockRestore();
		log.mockRestore();
		current = null;
	}
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const out: string[] = [];
	const t0 = process.hrtime.bigint();
	try {
		for (const path of plan.walks) {
			const d = await walk_one(plan, path);
			if (d === null) continue;
			const steps = path
				.slice(1)
				.map(
					(x, i) =>
						`  ${i + 1}. ${JSON.stringify(step_of(plan.states[path[i]!]!, plan.states[x]!))}`
				);
			out.push([d, 'the walk:', ...steps].join('\n'));
			if (stop_at_first) break;
		}
	} finally {
		const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
		const s = (Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1);
		process.stdout.write(`formal rig: ${plan.walks.length} walks, ${steps} steps, in ${s} s\n`);
	}
	return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
	const { planted, today, unseen } = rig_of(NAME);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

const rig_now = (): Rig => {
	if (current === null) throw new Error('the edge walk rig: no rig is walking');
	return current;
};

export function rig_setup(): void {
	vi.stubGlobal('caches', {
		default: {
			match: (url: string) => rig_now().cache_match(url),
			put: (url: string, res: Response) => rig_now().cache_put(url, res),
			delete: (url: string) => rig_now().cache_delete(url)
		}
	});
	vi.stubGlobal('fetch', (request: Request) => rig_now().origin_fetch(request));
	vi.useFakeTimers({
		toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
}

export function rig_teardown(): void {
	vi.useRealTimers();
	vi.unstubAllGlobals();
}

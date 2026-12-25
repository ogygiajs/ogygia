/**
 * postrender — runtime registry: each server's live settings, invalidation fan-out, single-flight.
 *
 * CONFIG SPLIT: `postrender({ ttl, default })` in the vite config's plugins is the SWITCH +
 * serializable policy (handed to the server half as its options); LIVE objects (store clients, purge
 * creds) are the plain argument of `postrender.handle({ store, edge })` in hooks.server.ts, which
 * makes them this server's RUNTIME when the hooks module evaluates (before the first request) and
 * hands that runtime to every request it sees. The server half reads a request's runtime from there;
 * `invalidate()` (a CMS webhook, outside any hook) reads the server's — the latest handle made in this
 * process (dev re-evaluates hooks.server.ts: the new one replaces the old). No handle at all → the
 * memory default, and the server half says so.
 *
 * One global slot: the app's `@ogygia/postrender` import and the server half the build lists can be
 * two module instances (src beside dist), and both must see the same runtime.
 */
import type { RequestEvent } from '@sveltejs/kit';
import {
	buggify,
	clock,
	flights,
	outbox,
	policy,
	registry,
	say,
	scope,
	slot as shared,
	type Scope,
	type Stale
} from '@ogygia/machine';
import type {
	PostrenderEntry,
	PostrenderPutOptions,
	PostrenderStore,
	PostrenderHandleOptions,
	EdgeAdapter
} from './types.ts';
import { MemoryStore } from './memory-store.ts';
import { in_subtree, normalize_prefix, store_key } from './key.ts';
import type { DevtoolsEventInput } from '@ogygia/core/plugin';
import { sourceTag } from '@ogygia/core/plugin/utils';
import { postrender_app } from './app.ts';
import { OgygiaError, warn } from './messages.ts';

declare const __OGYGIA_RULES__: boolean | undefined;
/** Dev and rules builds (a buggify point); folded out of any other. */
const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

/** One server's live settings: what its `postrender.handle({ store, edge })` was given. */
export interface Runtime {
	readonly store: PostrenderStore;
	readonly edges: readonly EdgeAdapter[];
}

interface Slot {
	/** the latest `postrender.handle()` made in this process, or null when none was */
	installed: Runtime | null;
	/** the requests a `postrender.handle()` saw first, with its runtime — keyed by the `Request`, not
	 *  the event: Kit's `sequence()` hands each handle its own traced copy of the event, and the
	 *  request is the one object they all share (core's facts key on it too) */
	handled: WeakMap<Request, Runtime>;
	/** the memory store used while no handle exists */
	fallback: Runtime | null;
}
const slot = shared<Slot>({
	name: 'ogygia.postrender',
	version: 1,
	make: () => ({ installed: null, handled: new WeakMap(), fallback: null })
});

/** A server event into the current request's devtools stream (a no-op unless devtools is on). */
function record(event: DevtoolsEventInput): void {
	postrender_app()?.devtools(event);
}

/** Said once for the process (a test's reset says it again). */
const replica_blindspot = say({ max: 1 });
const BLINDSPOT = 'postrender_edges_without_shared_store';

/** `postrender.handle(options)`'s first half: make these settings this server's runtime. */
export function install(options: PostrenderHandleOptions): Runtime {
	const edges = [...(options.edge ?? [])];
	// Edges without a SHARED store: each replica keeps its own memory LRU, so an invalidation
	// evicts THIS instance + purges the CDN, while sibling replicas keep serving their stale
	// copy to the CDN's refills. Say it once — multi-instance deploys want valkey/upstash/KV.
	if (edges.length && !options.store)
		replica_blindspot.once(BLINDSPOT, () => warn('postrender_edges_without_shared_store'));
	const runtime: Runtime = { store: options.store ?? new MemoryStore(), edges };
	slot.installed = runtime;
	return runtime;
}

/** The handle's per-request half: this request came through it, with these settings. */
export function mark_handled(event: RequestEvent, runtime: Runtime): void {
	slot.handled.set(event.request, runtime);
}

/** The runtime of the `postrender.handle()` that saw this request first, or null. */
export function handled_runtime(event: RequestEvent): Runtime | null {
	return slot.handled.get(event.request) ?? null;
}

/** The latest `postrender.handle()` made in this process, or null when hooks.server.ts has none. */
export function installed_runtime(): Runtime | null {
	return slot.installed;
}

/** This server's runtime: its handle's, else the memory default. */
export function current_runtime(): Runtime {
	return slot.installed ?? (slot.fallback ??= { store: new MemoryStore(), edges: [] });
}

/** Harness/test escape hatch: no handle made, a fresh memory default. */
export function reset_for_tests(): void {
	slot.installed = null;
	slot.handled = new WeakMap();
	slot.fallback = null;
	replica_blindspot.ok(BLINDSPOT);
	store_health = $machine.$run(health_def);
	renders.drop(() => true);
	guard_life.close();
	guard_life = scope();
}

/** Test-only: the newest page stamp a GET of `key` is not served now (null: none), as `store_hit`
 *  reads it. */
export function doubt_for_tests(key: string): number | null {
	const floor = doubted(key);
	return floor === -Infinity ? null : floor;
}

/** Test-only: how many guards are live, store effects the store has not confirmed whose TTL has
 *  not passed. */
export function guards_for_tests(): number {
	let n = 0;
	for (const _ of guards) n++;
	return n;
}

// ── cross-app thaw (federation) ──────────────────────────────────────────────────────────────
// Every invalidation that can be expressed as TAGS is announced through the shared `invalidated`
// hook; a `federate()` implements it and tells the peers that baked this app's fragments (see
// internal/notes/federation.md §4). Fire-and-forget: a peer that is down never fails a publish.
function notify_thaw(tags: string[] | 'all'): void {
	// oxlint-disable-next-line ogygia/no-silent-failures -- notify said each failed hook (plugin_hook_failed); a publish never fails on a peer
	void postrender_app()
		?.notify.invalidated(tags)
		.catch(() => {});
}

/** Evict every stored page carrying ANY of `tags` (origin + every edge). The receiving half of a
 *  thaw notice; also what `invalidate(fn, args)` does for one receipt tag. */
export async function invalidate_tags(
	tags: readonly string[],
	runtime: Runtime = current_runtime()
): Promise<string[]> {
	return (await evict_tags(tags, runtime)).keys;
}

/** `invalidate_tags`, with what the store failed to evict: the shared hook (a peer's thaw) must not
 *  answer "done" for a tag that is still stored (#287). */
export async function evict_tags(
	tags: readonly string[],
	runtime: Runtime = current_runtime()
): Promise<{ keys: string[]; failed: unknown[] }> {
	const evicts: Evicts = { tags };
	stale_flights(evicts);
	const { store, edges } = runtime;
	const evict_by_tag = store.evictByTag?.bind(store);
	if (!evict_by_tag) {
		warn('postrender_store_no_evict_by_tag');
		return { keys: [], failed: [] };
	}
	const keys = new Set<string>();
	const failed: unknown[] = [];
	const each = tags.map((tag) => ({ tag, guard: invalidation_guard({ tags: [tag] }) }));
	// @why a tag the store fails to evict, or does not answer in 2 s, is reported and skipped: the other tags still evict, and every page they named is still purged (test: test/store-guards.test.ts › a clear by tag on a store that never answers settles at 2 s, the tag said failed (#3202))
	// @why the tags evict together, each with its own 2 s, so a clear of any number of tags settles at 2 s (test: test/store-guards.test.ts › a clear of three tags on a store that never answers settles at 2 s, not 2 s per tag)
	await Promise.all(
		each.map(async ({ tag, guard }) => {
			const why = await evict_until(clears_out, {
				guard,
				key: tag,
				call: async () => {
					for (const key of await evict_by_tag(tag)) keys.add(key);
				}
			});
			if (why !== null) {
				warn('postrender_tag_evict_failed', { tag }, why);
				failed.push(why);
			}
		})
	);
	const jobs: Job[] = [];
	for (const key of keys)
		for (const edge of edges) jobs.push(edge_job(edge, (e) => e.purgeUrl(key)));
	await settle_all('invalidate(tags)', jobs);
	return { keys: [...keys], failed };
}

// ── read/write (hooks-facing; store failures NEVER fail a request) ─────────────────────────────

// A store down never fails a render, and is said: once per failing streak (postrender_store_failed),
// again only after a store call worked, so an outage does not fill the log.
//
// The store's health is `ok` or `failing`, and every failure is a new `failing` visit: the visit a
// call starts in is its mark. A call that answers ends the streak only when the visit is still that
// one, nothing failed since it started; a slow call that was out when the store went down, and
// answers after, leaves the streak be.
const health_def = $machine<{ ok: {}; failing: { reads: boolean; writes: boolean } }>()({
	name: 'postrender store',
	initial: 'ok',
	steps: { ok: ['failing'], failing: ['failing', 'ok'] }
});
let store_health = $machine.$run(health_def);
type Health = typeof store_health.now;

type CallKind = 'reads' | 'writes';
const kind_of = (op: string): CallKind => (op === 'get' ? 'reads' : 'writes');

function store_failed(op: string, key: string, error: unknown): void {
	const was = store_health.now;
	const kind = kind_of(op);
	store_health.$go('failing', {
		reads: kind === 'reads' || (was.kind === 'failing' && was.reads),
		writes: kind === 'writes' || (was.kind === 'failing' && was.writes)
	});
	if (was.kind === 'ok') warn('postrender_store_failed', { op, key }, error);
}

function store_answered(mark: Health, kind: CallKind): void {
	if (store_health.now === mark && mark.kind === 'failing' && mark[kind]) store_health.$go('ok');
}

/** `work` against the store: its failure is said, then thrown (for a caller that tries again). */
export async function store_call<T>(op: string, key: string, work: () => Promise<T>): Promise<T> {
	const mark = store_health.now;
	try {
		// (buggify: the store is down for this call, a shared store's blip: the page renders fresh
		// and is not kept, and the streak is said once)
		if (RULES && buggify.fires('postrender.store-down')) throw new Error('store down (buggify)');
		const out = await work();
		store_answered(mark, kind_of(op));
		return out;
	} catch (error) {
		store_failed(op, key, error);
		throw error;
	}
}

/** `work` against the store: its failure is said and answered `fallback`. */
async function guarded<T>(
	op: string,
	key: string,
	work: () => Promise<T>,
	fallback: T
): Promise<T> {
	try {
		return await store_call(op, key, work);
		// oxlint-disable-next-line ogygia/no-silent-failures -- store_call said it
	} catch {
		return fallback;
	}
}

export function store_get(runtime: Runtime, key: string): Promise<PostrenderEntry | null> {
	return guarded('get', key, () => runtime.store.get(key), null);
}

/** Write `entry` under `key`: true when the store answered that it took it; false when the put
 *  failed, which may still have landed in whole or in part (a reply lost after the write, a page
 *  written before its tags), so a render's page is taken back out after it (#3083, #3084). Its
 *  failure is said, never thrown. */
export function store_put(
	runtime: Runtime,
	key: string,
	entry: PostrenderEntry,
	options: PostrenderPutOptions
): Promise<boolean> {
	return guarded('put', key, () => runtime.store.put(key, entry, options).then(() => true), false);
}

const guard_def = $machine<{ writing: {}; out: {}; answered: {} }>()({
	name: 'postrender guard',
	initial: 'writing',
	steps: { writing: ['out'], out: ['answered'], answered: ['out'] }
});
const start_phase = () => $machine.$run(guard_def);

type Guard = {
	readonly cover: Evicts;
	readonly page_tags: readonly string[] | undefined;
	readonly written: number | null;
	readonly since: number | null;
	readonly phase: ReturnType<typeof start_phase>;
	doubts: number | null;
	readonly life: Scope;
};

const guards = registry<Guard>();
let guard_life: Scope = scope();
const MAX_TTL = 86_400;
const server_ttl = (): number => postrender_app()?.options.ttl ?? MAX_TTL;

// @why every copy a guard doubts was stamped before it opened, so once the TTL from then has passed no read serves it, however late its write lands (test: test/store-guards.test.ts › a post whose evict never answers stops holding its page once the TTL passed (#3202))
function open_guard(
	cover: Evicts,
	page: { tags: readonly string[]; written: number; ttl: number } | null
): Guard {
	const life = guard_life.child();
	const phase = start_phase();
	if (page === null) phase.$go('out');
	const guard: Guard = {
		cover,
		page_tags: page?.tags,
		written: page?.written ?? null,
		since: page === null ? clock.wall() : null,
		phase,
		doubts: null,
		life
	};
	guards.add(guard, life);
	life.defer(() => phase.stop());
	life.timeout(() => life.close(), (page?.ttl ?? server_ttl()) * 1000);
	return guard;
}

const invalidation_guard = (cover: Evicts): Guard => open_guard(cover, null);

function doubt(guard: Guard, at: number): void {
	guard.doubts = Math.max(guard.doubts ?? -Infinity, at);
}

// @why a write an invalidation covers while its put is out is doubted by the invalidation, not by its flight, so it holds after the flight settled (test: test/store-guards.test.ts › a stale render’s put that lands after its flight settled is not served after the clear)
function doubt_writes(evicts: Evicts): void {
	for (const g of guards)
		if (
			g.written !== null &&
			g.phase.now.kind === 'writing' &&
			'url' in g.cover &&
			covers(evicts, g.cover.url)
		)
			doubt(g, g.written);
}

const blocks_stores = (g: Guard): boolean =>
	g.phase.now.kind === 'out' || (g.phase.now.kind === 'writing' && g.doubts !== null);

function evicting(key: string, tags: readonly string[]): boolean {
	for (const g of guards) if (blocks_stores(g) && covers(g.cover, key, tags)) return true;
	return false;
}

function doubted(key: string): number {
	let floor = -Infinity;
	for (const g of guards)
		if (g.doubts !== null && covers(g.cover, key)) floor = Math.max(floor, g.doubts);
	return floor;
}

/**
 * Store a render's page, unless an evict of the page is out (a clear's, a post's, or a stale
 * render's write and its take-back): that evict may land after the write, whatever order the store
 * answers in (#2921), so the render is sent to its visitor and stores nothing, as a stale one does;
 * the next render stores. An invalidation that starts while the write is out ends the render's
 * flight (it may have read what the invalidation changes), and its evict may run before the write
 * lands: the page is then taken back out, through the same tried-again evict a post waits for.
 * A put that fails may still have landed, in whole or in part (a page without the tags a clear
 * finds it by), so its page is taken back out too, stale or not (#3083, #3084); a render no
 * publish made stale does not wait for that take-back. `'kept'` when it stays stored;
 * `'evict-out'` when an evict of the page was out; `'not-kept'` when its flight was stale or the
 * put failed.
 *
 * Each such store effect is a GUARD until the store confirms it (a call of it answers ok) or the
 * TTL from when it opened passes; nothing else ends it: not a wait, a flight or a new handle. While
 * a call of it may still land (#3198), no render stores under it. A write an invalidation covered
 * while its put was out is DOUBTED from its own stamp, and an invalidation the store did not
 * confirm (refused, or given up at 2 s) from when it started: a GET is not served a copy stamped at
 * or before a doubt (#332, #3200, #3201). A copy stamped later came from a render that started
 * after, so it is stored and served at once. A store call that never answers keeps its page
 * unstored in this process until that TTL (#3202): fresh renders, never a stale page.
 */
export async function store_render(
	runtime: Runtime,
	key: string,
	entry: PostrenderEntry,
	options: PostrenderPutOptions,
	flight: Flight
): Promise<'kept' | 'evict-out' | 'not-kept'> {
	if (flight.stale) return 'not-kept';
	if (evicting(key, options.tags ?? [])) return 'evict-out';
	return (await write_render(runtime, key, entry, options)) ? 'kept' : 'not-kept';
}

async function write_render(
	runtime: Runtime,
	key: string,
	entry: PostrenderEntry,
	options: PostrenderPutOptions
): Promise<boolean> {
	const guard = open_guard(
		{ url: key },
		{ tags: options.tags ?? [], written: entry.created, ttl: options.ttl }
	);
	const stored = await store_put(runtime, key, entry, options);
	if (stored && guard.doubts === null) {
		guard.life.close();
		return true;
	}
	const mark = store_health.now;
	// @why the take-back counts as an evict of the page while it is out, so no render stores under it (test: test/postrender.test.ts › a render of the same page for another host stores nothing while a failed put’s page is being taken back out (#3084))
	// @why a page another host stored before the take-back started is taken out with it, a lost cache entry and never a stale one (test: test/postrender.test.ts › a page another host stored while a failed put was out is taken out with it, a lost cache entry and never a stale one (#3084))
	const taken = evict_until(evicts_out, {
		guard,
		key,
		call: () => runtime.store.evict(key)
	});
	if (guard.doubts === null) {
		// @why a render no publish made stale has a fresh page, so its visitor does not wait for the take-back (test: test/postrender.test.ts › a failed put of a render no publish made stale answers without waiting for its page to be taken back out (#3084))
		// oxlint-disable-next-line ogygia/no-silent-failures -- evict_until never rejects: a take-back given up is said by store_failed
		void taken.then((why) => {
			if (why === null) store_answered(mark, 'writes');
		});
		return false;
	}
	if ((await taken) === null) store_answered(mark, 'writes');
	return false;
}

/** What the store keeps for the page `key`, as a GET may serve it: null when a guard doubts its
 *  stamp, when the get was sent or when it answered, since the store may have read the copy before
 *  an evict landed and answered after it (#332, #2920). */
export async function store_hit(runtime: Runtime, key: string): Promise<PostrenderEntry | null> {
	const before = doubted(key);
	const hit = await store_get(runtime, key);
	const floor = Math.max(before, doubted(key));
	return hit !== null && hit.created <= floor ? null : hit;
}

// ── single-flight ──────────────────────────────────────────────────────────────────────────────
// The stampede law (the harness DEFINES it): N concurrent cold requests for an ELIGIBLE page =
// ONE render. The first request opens the page's flight; joiners await the outcome. `stored: null`
// means the flight rendered but the page proved ineligible — joiners then render themselves
// (correct: ineligible pages are per-request by definition).

export type FlightOutcome = { stored: PostrenderEntry | null };

/**
 * One page's render, opened by the request that renders it: that request settles it exactly once,
 * however it ends (the plugin's `done` settles one nothing else did), with what it stored, or null.
 * An invalidation that would have evicted its page ends it while it renders (`stale`: what it read
 * may be the page from before the publish): it is not stored, and the requests that joined it are
 * let go at once to ask again (#194).
 */
export class Flight {
	/** the page's store key */
	readonly key: string;
	/** the host it renders for: one host's render is never another's to join */
	readonly host: string;
	readonly outcome: Promise<FlightOutcome>;
	#settle!: (outcome: FlightOutcome) => void;
	#settled = false;
	/** the flight's own signal: it aborts when an invalidation ends the flight */
	#signal: AbortSignal | null = null;

	constructor(key: string, host: string) {
		this.key = key;
		this.host = host;
		this.outcome = new Promise((settle) => (this.#settle = settle));
	}

	/** An invalidation ended it while it rendered. */
	get stale(): boolean {
		return !this.#settled && this.#signal?.aborted === true;
	}

	/** Settle it (once: a second settle does nothing). */
	settle(outcome: FlightOutcome): void {
		if (this.#settled) return;
		this.#settled = true;
		this.#settle(outcome);
	}

	/** The flight's work: its outcome, once its request settles it. */
	_fly(signal: AbortSignal): Promise<FlightOutcome> {
		this.#signal = signal;
		return this.outcome;
	}
}

/** The renders in progress, one per page: nothing is kept (the store keeps what they stored). The
 *  request that opens one holds it until it settles it. */
const renders = flights.keyed<Flight>()({
	name: 'postrender flight',
	key: ['key', 'host'],
	ignore: { _fly: 'the request that opens a page render runs it: the others join it' },
	keep: 0,
	run: (flight, signal): Promise<FlightOutcome> => flight._fly(signal)
});

/** The render of `key` for `host` in progress: join it (its outcome, `STALE` when an invalidation
 *  ended it), or, with none out, open it (`opened`: this request renders the page, and settles it
 *  however it ends). */
export function enter_flight(
	key: string,
	host = ''
): { opened: Flight } | { joined: Promise<FlightOutcome | Stale> } {
	const flight = new Flight(key, host);
	const opens = renders.peek({ key, host }) === undefined;
	const outcome = renders.get(flight);
	return opens ? { opened: flight } : { joined: outcome };
}

type Evicts = { url: string } | { prefix: string } | { tags: readonly string[] };

function covers(evicts: Evicts, key: string, tags?: readonly string[]): boolean {
	if ('url' in evicts) return key === evicts.url;
	if ('prefix' in evicts) return in_subtree(key, evicts.prefix);
	return tags === undefined || evicts.tags.some((tag) => tags.includes(tag));
}

/** An invalidation is starting: a render still out for a page it evicts may have read what it
 *  changes. It ends the renders whose page it would have evicted, had it been stored; the others go
 *  on and store. */
function stale_flights(evicts: Evicts): void {
	doubt_writes(evicts);
	renders.drop(({ key }) => covers(evicts, key));
}

// ── invalidation fan-out ───────────────────────────────────────────────────────────────────────
// Fan-out lives HERE, not in adapters: store evict + allSettled purge across every edge.
// Neither the store nor an edge being down fails the publish: each failure surfaces as a warning
// naming what failed, never a throw.

/** One fan-out call and what it reached (named in the warning when it fails). */
interface Job {
	what: string;
	run: Promise<unknown>;
}

/** A call as a promise, a synchronous throw included. */
const attempt = (call: () => Promise<unknown>): Promise<unknown> => Promise.resolve().then(call);

const store_job = (op: string, evicts: Evicts, call: () => Promise<unknown>): Job => ({
	what: `the store failed to ${op}`,
	run: evict_until(clears_out, { guard: invalidation_guard(evicts), key: op, call }).then((why) => {
		if (why !== null) throw why;
	})
});

const edge_job = (edge: EdgeAdapter, call: (edge: EdgeAdapter) => Promise<unknown>): Job => ({
	what: `the purge at edge "${edge.name}" failed`,
	run: attempt(() => call(edge))
});

async function settle_all(label: string, jobs: readonly Job[]): Promise<void> {
	const results = await Promise.allSettled(jobs.map((job) => job.run));
	results.forEach((r, i) => {
		if (r.status === 'rejected')
			warn('postrender_fanout_failed', { label, what: jobs[i].what }, r.reason);
	});
}

/** A function stamped by the `import.meta.og.source` macro (core's data sources). */
type SourceFn = (...args: never[]) => unknown;

/**
 * Evict everywhere — two shapes:
 *   `invalidate('/fr/fr/solar/')`         exact URL (the v1 keying law: publish payloads carry it)
 *   `invalidate(loadContent, [args])`     og.source PRECISION: the reverse index answers which
 *                                         stored pages consumed `(source, args)` — those exact
 *                                         URLs are evicted at origin AND purged at every edge.
 * Reaches the store and edges `postrender.handle()` was given in hooks.server.ts.
 */
export async function invalidate(target: string | SourceFn, args?: unknown[]): Promise<void> {
	if (typeof target === 'string') {
		const key = store_key(target);
		const evicts: Evicts = { url: key };
		stale_flights(evicts);
		record({ domain: 'server', name: 'server.postrender', op: 'invalidate', url: key });
		const { store, edges } = current_runtime();
		const jobs = [store_job(`evict ${key}`, evicts, () => store.evict(key))];
		for (const edge of edges) jobs.push(edge_job(edge, (e) => e.purgeUrl(key)));
		await settle_all('invalidate', jobs);
		// peers file the pages that baked THIS route under `p:<me>:<path>` — tell them
		notify_thaw([`p:${key}`]);
		return;
	}
	const tag = sourceTag(target, args ?? []);
	if (!tag) {
		throw new OgygiaError('postrender_invalidate_not_source');
	}
	await invalidate_tags([tag]); // (which stales the flights)
	// peers file the pages that baked a fragment which read this source under `r:<me>:<tag>`
	notify_thaw([tag]);
}

/** Bulk eviction by URL subtree — `{ prefix: '/fr/fr/' }` is a locale nuke, `{ prefix: '/docs' }`
 *  a section nuke. One origin scan + one purge per edge (Akamai: prefix tag; CloudFront: wildcard;
 *  Cloudflare: prefix purge). */
export async function invalidateWhere(filter: { prefix: string }): Promise<void> {
	const prefix = normalize_prefix(store_key(filter.prefix));
	const evicts: Evicts = { prefix };
	stale_flights(evicts);
	record({ domain: 'server', name: 'server.postrender', op: 'invalidate-where', url: prefix });
	const { store, edges } = current_runtime();
	const jobs = [store_job(`evict prefix ${prefix}`, evicts, () => store.evictWhere({ prefix }))];
	for (const edge of edges) jobs.push(edge_job(edge, (e) => e.purgeWhere({ prefix })));
	await settle_all('invalidateWhere', jobs);
	// a subtree nuke has no per-page receipts to name — peers thaw EVERYTHING they baked from
	// this app (the safe over-approximation; `{ prefix: '/' }` is also the manual deploy thaw)
	notify_thaw('all');
}

/** How the origin store is tried again for an evict a response waits for: three quick tries within
 *  2 s. The post's answer waits for it, so a store that is down costs the visitor that, not more. */
const STORE_POLICY = policy({ attempts: 3, backoff: [50, 250], jitter: 0.2, deadline: 2000 });

type Evict = { guard: Guard; key: string; call: () => Promise<unknown>; error?: unknown };

const evicts_by = (name: string, retry: ReturnType<typeof policy>, said: boolean) =>
	outbox<Evict>({
		name,
		send: (e) => {
			if (!e.guard.phase.$move('writing', 'out')) e.guard.phase.$move('answered', 'out');
			return attempt(e.call).then(
				() => e.guard.life.close(),
				(error: unknown) => {
					e.guard.phase.$move('out', 'answered');
					end_if_spent(e);
					throw error;
				}
			);
		},
		retry,
		giveUp: (e, error) => {
			e.error = error;
			end_if_spent(e);
			if (said) store_failed('evict', e.key, error);
		},
		waitUntil: (work) => postrender_app()?.keepAlive(work)
	});

// @why a write's take-back given up and answered, with no doubt, neither holds stores nor doubts a copy, so its guard ends then and not at the TTL (test: test/store-guards.test.ts › renders while the store refuses every put and evict leave no guard once their take-backs are given up)
function end_if_spent(e: Evict): void {
	const g = e.guard;
	if (
		e.error !== undefined &&
		g.written !== null &&
		g.doubts === null &&
		g.phase.now.kind === 'answered'
	)
		g.life.close();
}

// @why a try given up at the deadline still holds its page, so no render stores under it until it lands (test: test/postrender.test.ts › a page stored after a take-back gives up is not deleted when that take-back lands late)
// @why a stale render's take-back given up at the deadline still retracts its page until it lands (test: test/postrender.test.ts › a GET after a clear is not served the page from before it while that page’s given-up take-back is still out)
const evicts_out = evicts_by('postrender self-evict', STORE_POLICY, true);
// @why a clear's evict is tried once, as before its wait had a deadline: a store error is the clear's failure, said by its warning (test: test/deploy.test.ts › an old build’s check tried again after its evict failed, with nothing written, does not write over the marker a newer build wrote since)
const clears_out = evicts_by(
	'postrender clear',
	policy({ attempts: 1, backoff: 0, deadline: 2000 }),
	false
);

// @why an invalidation answered without the store's ok (refused, or given up at 2 s) doubts every copy stamped before it started, for a GET that comes after it (test: test/store-guards.test.ts › a GET after a clear whose evict the store refused is not served the page from before it, and a fresh render is stored and served)
async function evict_until(out: typeof evicts_out, e: Evict): Promise<unknown> {
	if (await out.put(e)) return null;
	if (e.guard.since !== null) doubt(e.guard, e.guard.since);
	return e.error ?? new Error('the store did not answer the evict in time');
}

/** Action self-evict: a successful non-GET on a page URL evicts that URL (origin only — the edge
 *  copy follows via its s-maxage or the app's explicit invalidate). Settles once the store took it
 *  out, or gave up (it never rejects): the response waits for it, so the redirect's GET right after
 *  cannot be answered with the page from before the post (#283). Given up, it guards the page as
 *  {@link store_render} says: the GET after the post renders it fresh until the store confirms the
 *  evict or the TTL passes (#3200). */
// @why a post's evict given up, while out or refused, doubts the page from before the post (test: test/store-guards.test.ts › the GET after a post is not served the page from before it while the post’s given-up evict is still out (#3200))
export async function self_evict(runtime: Runtime, pathname: string): Promise<void> {
	const evicts: Evicts = { url: pathname };
	stale_flights(evicts);
	record({ domain: 'server', name: 'server.postrender', op: 'self-evict', url: pathname });
	const mark = store_health.now;
	const why = await evict_until(evicts_out, {
		guard: invalidation_guard(evicts),
		key: pathname,
		call: () => runtime.store.evict(pathname)
	});
	if (why === null) store_answered(mark, 'writes');
}

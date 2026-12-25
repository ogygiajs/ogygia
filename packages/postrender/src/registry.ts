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
	flights,
	noop,
	outbox,
	policy,
	registry,
	say,
	scope,
	slot as shared,
	STALE,
	type Fresh,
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
	/** Open while this store is the server's: a handle made after it with another store, or a test's
	 *  reset, closes it: the evict guards and the waits on the store end with it (a retract guard lasts
	 *  until the store answers). A handle given the same store keeps it. */
	readonly life: Scope;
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
	const store = options.store ?? new MemoryStore();
	const was = slot.installed;
	// @why a dev re-run of hooks.server.ts keeps the store module, so the same store keeps its guards (test: test/store-replaced.test.ts › a GET after the hooks re-ran with the same store is not served the page a stale render wrote before a clear (#3202))
	const life = was?.store === store ? was.life : scope();
	if (life !== was?.life) was?.life.close();
	slot.fallback?.life.close();
	slot.fallback = null;
	const runtime: Runtime = { store, edges, life };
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
	return (
		slot.installed ?? (slot.fallback ??= { store: new MemoryStore(), edges: [], life: scope() })
	);
}

function retire(): void {
	slot.installed?.life.close();
	slot.fallback?.life.close();
	slot.fallback = null;
}

/** Harness/test escape hatch: no handle made, a fresh memory default. */
export function reset_for_tests(): void {
	retire();
	process_life.close();
	process_life = scope();
	slot.installed = null;
	slot.handled = new WeakMap();
	slot.fallback = null;
	replica_blindspot.ok(BLINDSPOT);
	store_health = $machine.$run(health_def);
	renders.drop(() => true);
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
	// A tag the store fails to evict is reported and skipped: the other tags still evict, and every
	// page they named is still purged at the edges.
	const keys = new Set<string>();
	const failed: unknown[] = [];
	const answered = new Set<string>();
	const evict_each = async (): Promise<void> => {
		for (const tag of tags) {
			try {
				for (const key of await evict_by_tag(tag)) keys.add(key);
			} catch (e) {
				warn('postrender_tag_evict_failed', { tag }, e);
				failed.push(e);
			}
			answered.add(tag);
		}
	};
	if ((await taking_out(runtime, { evicts, flight: null, retracts: false }, evict_each)) === STALE)
		for (const tag of tags) {
			if (answered.has(tag)) continue;
			const reason = replaced();
			warn('postrender_tag_evict_failed', { tag }, reason);
			failed.push(reason);
		}
	const jobs: Job[] = [];
	for (const key of keys)
		for (const edge of edges) jobs.push(edge_job(edge, (e) => e.purgeUrl(key)));
	await settle_all('invalidate(tags)', jobs);
	return { keys: [...keys], failed: [...failed] };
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

type Taking =
	| { evicts: Evicts; flight: null; retracts: boolean }
	| { evicts: { url: string }; flight: Flight };
const taking = registry<Taking>();
const retracts = registry<Taking>();
let process_life: Scope = scope();

const replaced = (): Error =>
	new Error(
		'a new postrender.handle() was given another store before this one answered; the call may still land'
	);

// @why a retract guard outlives the handle, so another client to the same store never serves a pre-clear page (test: test/store-replaced.test.ts › a GET after a new handle with another client to the same store is not served the page a stale render wrote before a clear (#3202))
function holding<T>(runtime: Runtime, taken: Taking, work: () => Promise<T>): Promise<T> {
	const held = taking.add(taken, runtime.life);
	const retract =
		taken.flight !== null || taken.retracts ? retracts.add(taken, process_life) : noop;
	return work().finally(() => {
		held();
		retract();
	});
}

// @why a new handle with another store ends the guard and the wait, never the call (test: test/postrender.test.ts › a post whose evict never answers stops guarding its page once a new handle replaces that store (#3202))
// @why a call made after its store was replaced is still sent (test: test/store-replaced.test.ts › a post that began before the hooks re-ran with the same store still evicts its page (#3202))
function taking_out<T>(
	runtime: Runtime,
	taken: Taking,
	work: () => Promise<T>
): Promise<Fresh<T> | Stale> {
	const run = holding(runtime, taken, work);
	// oxlint-disable-next-line ogygia/no-silent-failures -- a failure after the wait settled STALE: its caller said replaced() for it
	run.catch(noop);
	return runtime.life.task(() => run);
}

function evicting(key: string, tags: readonly string[]): boolean {
	for (const t of taking)
		if ((t.flight === null || t.flight.stale) && covers(t.evicts, key, tags)) return true;
	return false;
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
 * publish made stale does not wait for that take-back (see {@link take_back}). `'kept'` when it
 * stays stored; `'evict-out'` when an evict of the page was out; `'not-kept'` when its flight was
 * stale or the put failed.
 *
 * From the moment its flight goes stale until that evict ends, the page is RETRACTING: what the
 * store holds for it may be the page from before the invalidation, so no hit is served from it
 * (#332). An evict ends when the store answers every call sent for it: one the outbox gave up on at
 * its deadline takes no signal and may land later, so it guards the page until it does (#3198). A
 * store call that never answers keeps its page unstored in this process, until a new handle is given
 * another store: fresh renders, never a stale page.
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
	const kept = await taking_out(runtime, { evicts: { url: key }, flight }, () =>
		write_render(runtime, key, entry, options, flight)
	);
	return kept === true ? 'kept' : 'not-kept';
}

async function write_render(
	runtime: Runtime,
	key: string,
	entry: PostrenderEntry,
	options: PostrenderPutOptions,
	flight: Flight
): Promise<boolean> {
	const stored = await store_put(runtime, key, entry, options);
	if (stored && !flight.stale) return true;
	if (!flight.stale) {
		take_back(runtime, key);
		return false;
	}
	const mark = store_health.now;
	const put = self_evicts.put({ runtime, key, retracts: true });
	const taken = $await(
		runtime.life.task(() => put),
		false
	);
	if (taken) store_answered(mark, 'writes');
	return false;
}

// @why a render no publish made stale has a fresh page, so its visitor does not wait for the take-back (test: test/postrender.test.ts › a failed put of a render no publish made stale answers without waiting for its page to be taken back out (#3084))
// @why the take-back counts as an evict of the page while it is out, so no render stores under it (test: test/postrender.test.ts › a render of the same page for another host stores nothing while a failed put’s page is being taken back out (#3084))
// @why a page another host stored before the take-back started is taken out with it, a lost cache entry and never a stale one (test: test/postrender.test.ts › a page another host stored while a failed put was out is taken out with it, a lost cache entry and never a stale one (#3084))
function take_back(runtime: Runtime, key: string): void {
	const mark = store_health.now;
	// oxlint-disable-next-line ogygia/no-silent-failures -- the outbox never rejects: a take-back it gives up on is said by store_failed
	void taking_out(runtime, { evicts: { url: key }, flight: null, retracts: false }, () =>
		self_evicts.put({ runtime, key, retracts: false })
	).then((taken) => {
		if (taken === true) store_answered(mark, 'writes');
	});
}

/** A stale render's page is being taken back out of the store: a hit for it is a miss. */
function retracting(key: string): boolean {
	for (const t of retracts)
		if ((t.flight === null ? t.retracts : t.flight.stale) && covers(t.evicts, key)) return true;
	return false;
}

/** What the store keeps for the page `key`, as a GET may serve it: null when a stale render's page
 *  was being taken back out when the get was sent, or when it answered, since the store may have
 *  read the stale write before the take-back landed and answered after it (#332, #2920). */
export async function store_hit(runtime: Runtime, key: string): Promise<PostrenderEntry | null> {
	const before = retracting(key);
	const hit = await store_get(runtime, key);
	return before || retracting(key) ? null : hit;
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

const store_job = (
	runtime: Runtime,
	op: string,
	evicts: Evicts,
	call: () => Promise<unknown>
): Job => ({
	what: `the store failed to ${op}`,
	run: taking_out(runtime, { evicts, flight: null, retracts: false }, () => attempt(call))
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
		else if (r.value === STALE)
			warn('postrender_fanout_failed', { label, what: jobs[i].what }, replaced());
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
		const runtime = current_runtime();
		const { store, edges } = runtime;
		const jobs = [store_job(runtime, `evict ${key}`, evicts, () => store.evict(key))];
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
	const runtime = current_runtime();
	const { store, edges } = runtime;
	const jobs = [
		store_job(runtime, `evict prefix ${prefix}`, evicts, () => store.evictWhere({ prefix }))
	];
	for (const edge of edges) jobs.push(edge_job(edge, (e) => e.purgeWhere({ prefix })));
	await settle_all('invalidateWhere', jobs);
	// a subtree nuke has no per-page receipts to name — peers thaw EVERYTHING they baked from
	// this app (the safe over-approximation; `{ prefix: '/' }` is also the manual deploy thaw)
	notify_thaw('all');
}

/** How the origin store is tried again for an evict a response waits for: three quick tries within
 *  2 s. The post's answer waits for it, so a store that is down costs the visitor that, not more. */
const STORE_POLICY = policy({ attempts: 3, backoff: [50, 250], jitter: 0.2, deadline: 2000 });

/** One page's stored copy to take out of one runtime's store. */
type Evict = { runtime: Runtime; key: string; retracts: boolean };

/** A post's evicts: tried again, kept alive by the platform past the response when the post does
 *  not wait (it does: `self_evict`'s caller), and said with the store's failure when given up. */
// @why a try given up at the deadline still holds its page, so no render stores under it until it lands (test: test/postrender.test.ts › a page stored after a take-back gives up is not deleted when that take-back lands late)
// @why a stale render's take-back given up at the deadline still retracts its page until it lands (test: test/postrender.test.ts › a GET after a clear is not served the page from before it while that page’s given-up take-back is still out)
// @why a try is answered by the store, never by a new handle, so a failed try is tried again (test: test/store-replaced.test.ts › a post whose first try failed is tried again after the hooks re-ran with the same store (#3202))
const self_evicts = outbox<Evict>({
	name: 'postrender self-evict',
	send: (e) =>
		holding(e.runtime, { evicts: { url: e.key }, flight: null, retracts: e.retracts }, () =>
			attempt(() => e.runtime.store.evict(e.key))
		),
	retry: STORE_POLICY,
	giveUp: (e, error) => store_failed('evict', e.key, error),
	waitUntil: (work) => postrender_app()?.keepAlive(work)
});

/** Action self-evict: a successful non-GET on a page URL evicts that URL (origin only — the edge
 *  copy follows via its s-maxage or the app's explicit invalidate). Settles once the store took it
 *  out, or gave up (it never rejects): the response waits for it, so the redirect's GET right after
 *  cannot be answered with the page from before the post (#283). */
export async function self_evict(runtime: Runtime, pathname: string): Promise<void> {
	const evicts: Evicts = { url: pathname };
	stale_flights(evicts);
	record({ domain: 'server', name: 'server.postrender', op: 'self-evict', url: pathname });
	const mark = store_health.now;
	const taken = await taking_out(runtime, { evicts, flight: null, retracts: false }, () =>
		self_evicts.put({ runtime, key: pathname, retracts: false })
	);
	if (taken === true) store_answered(mark, 'writes');
}

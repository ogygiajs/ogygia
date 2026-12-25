/**
 * THE PAGE OF A RENDER — one model for every server render ogygia starts
 * (internal/notes/region-page-context.md).
 *
 * A region always belongs to a page. Which page, and where its facts come from, depends on the
 * request the render runs in — three venues, one answer shape (Kit's `page`):
 *
 *  - IN THE PAGE: a Kit page request. Its render recorded the page (Region.svelte, the routeless
 *    document root): that snapshot IS the page, the live event fills what it lacks.
 *  - FOR A PAGE: a request rendering on behalf of a page it is not — the islands endpoint (a hole, a
 *    batch) or a remote function call (a `query` / `command` rendering a region). Its page is the
 *    same-origin `Referer` (the runtime's and Kit's client fetches send the full URL same-origin).
 *    Identity (url) from there; `page.data`, `params`, `route` from Kit's data request for that page,
 *    looked up once per request and only for a render that reads `page.data` (server/page-facts.ts).
 *  - ITS OWN: anything else (no Referer, cross-origin, an ESI subrequest, a `+server.ts`): the
 *    request's own url, params and route; no `page.data`.
 *
 * Nothing here trusts the browser for data: a Referer only names a page; its facts are the server's,
 * for this visitor, now.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { devalue_text } from './devalue-text.ts';
import {
	clock,
	flights,
	lru,
	plainQueue,
	say,
	scope,
	STALE,
	type Place,
	type Queue,
	type Scope
} from '@ogygia/machine';
import { page_facts as page_facts_policy } from '../policies.ts';
import { request_local } from '../plugin/request-scope.ts';
import { createHash } from 'node:crypto';
import {
	open_reads,
	UNNAMED_FACTS,
	UNNAMED_READ,
	type FactsRead,
	type Reads
} from '../plugin/reads.ts';
import { facts_of as request_facts } from '../plugin/facts.ts';
import { renders_for_a_page } from './endpoint.ts';
import type { KitPage } from './kit-context.ts';
import type { PageSnapshot } from '../page-seed-registry.ts';
import {
	look_up_page,
	lookup_fetched,
	lookup_opened,
	type NodeMask,
	type PageFacts
} from './page-facts.ts';
import type { ServerManifestModule } from '../contract/virtual-modules.ts';
import { shape_page_data, type SeedAsk } from './seed-shape.ts';
import { PAGE_FACTS_SCRIPT_TYPE } from '../page-facts-script.ts';
import { line, warn } from '../messages/server.ts';
import { note_hole_page_read, note_page_lookup_key_skipped } from './rules.ts';
import {
	browser_of,
	cookie_jar,
	facts_address,
	facts_version,
	jar_after,
	KEPT_FACTS_READ,
	KeptFacts,
	plain_facts,
	revive_dates,
	type FactsKind,
	visitor_of,
	type KeptPage
} from './kept-facts.ts';
import { parse as devalue_parse } from 'devalue';
import { is_islands_endpoint } from './endpoint.ts';
import { unwatched_address } from '../plugin/reads.ts';
import { server_ports } from '../server-ports.ts';

type Transport = Record<
	string,
	{ decode: (v: unknown) => unknown; encode: (v: unknown) => unknown }
>;

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

const look_up_said = new WeakMap<Request, 'skipped' | 'asked'>();

type RouteNodes = ServerManifestModule['route_page_nodes'];

/** Where a dev warning goes, and the build's server nodes of each page route (the handle's
 *  settings). */
export function configure_render_page(o: {
	warn: ((message: string) => void) | null;
	nodes: RouteNodes;
}): void {
	const ports = server_ports();
	if (!ports) return;
	ports.render_page_warn = o.warn;
	ports.render_page_nodes = o.nodes;
}

/** The most page paths a process remembers the route of. */
export const PAGE_ROUTES_KEPT = 512;

class PageRoutes {
	static #held: PageRoutes | undefined;
	static get(): PageRoutes {
		return (PageRoutes.#held ??= new PageRoutes());
	}
	static reset(): void {
		PageRoutes.#held = undefined;
	}
	readonly #by_path = lru<string, string>({ name: 'page routes', max: PAGE_ROUTES_KEPT });
	readonly #differ = new Set<string>();
	readonly #moved = new Set<string>();

	seen(path: string, route: string): void {
		this.#by_path.set(path, route);
	}

	route(path: string): string | undefined {
		return this.#by_path.get(path);
	}

	moved(path: string, route: string): boolean {
		this.#by_path.delete(path);
		if (!this.#moved.has(route)) {
			this.#moved.add(route);
			return false;
		}
		return this.newly_differs(route);
	}

	newly_differs(route: string): boolean {
		if (this.#differ.has(route)) return false;
		this.#differ.add(route);
		return true;
	}

	trusted(route: string): boolean {
		return !this.#differ.has(route);
	}
}

/** A page request Kit matched to `route_id`: its path's route, for the lookups of it that follow. */
export function note_page_route(path: string, route_id: string | null): void {
	const nodes = server_ports()?.render_page_nodes;
	if (route_id !== null && nodes?.[route_id]) PageRoutes.get().seen(path, route_id);
}

/**
 * Which nodes a lookup of `page` runs, for the `page.data` keys its request `need`s (null: every
 * node). Every layout runs, so a layout guard that redirects or throws keeps guarding. The page's
 * own load is left out only when the build knows its keys and none of them is needed. Null, and
 * the page is looked up whole, when the route is not known yet, the build has no answer for it,
 * Kit disagreed with the build about it, the page has no server load, or its load runs anyway.
 */
export function plan_lookup(page: URL, need: ReadonlySet<string> | null): NodeMask | null {
	const table = server_ports()?.render_page_nodes;
	if (need === null || !table) return null;
	const routes = PageRoutes.get();
	const route = routes.route(page.pathname);
	if (route === undefined || !routes.trusted(route)) return null;
	const nodes = table[route]?.nodes;
	if (!nodes || nodes.length === 0) return null;
	const leaf = nodes[nodes.length - 1];
	if (leaf === null || leaf === true || leaf.some((k) => need.has(k))) return null;
	return { route, nodes, mask: `${'1'.repeat(nodes.length - 1)}0` };
}

const needs = new WeakMap<Request, Set<string> | null>();
const asked_versions = new WeakMap<Request, string | null>();

/**
 * The islands endpoint, before it renders a request's holes: the `page.data` keys one of them
 * reads (null: not known), and the page version it carries (its `pv`). A request's lookup brings
 * the union of what was declared; a request that declared nothing looks its page up whole. A
 * request whose holes that read the page all carry one version may render from the facts its
 * page view kept for it.
 */
export function need_page_keys(
	request: Request,
	keys: readonly string[] | null,
	version: string | null = null
): void {
	const had = needs.get(request);
	if (keys === null || had === null) needs.set(request, null);
	else if (had === undefined) needs.set(request, new Set(keys));
	else for (const k of keys) had.add(k);
	if (keys !== null && keys.length === 0) return;
	const asked = asked_versions.get(request);
	asked_versions.set(request, asked === undefined || asked === version ? version || null : null);
}

export { renders_for_a_page };

/** The page a request renders for: the same-origin Referer of a request rendering for a page, else
 *  the request's own url. The page is the render's identity, not a read about the visitor: a
 *  render that sees it is keyed by it, or not kept (test/render-cache-page-identity.test.ts). */
export function page_url_of(event: RequestEvent): URL {
	if (!renders_for_a_page(event)) return event.url;
	// (past the instance's watched `get`, plugin/reads.ts: the render's own read of it still counts)
	const referer = Headers.prototype.get.call(event.request.headers, 'referer');
	if (!referer) return event.url;
	try {
		const page = new URL(referer);
		if (page.origin === event.url.origin) return page;
		// oxlint-disable-next-line ogygia/no-silent-failures -- a malformed referer: the request's own URL
	} catch {}
	return event.url;
}

/** What one look-up of a request's page reads. */
type LookUp = {
	page: URL;
	fetch: (input: string, init?: RequestInit) => Promise<Response>;
	decoders: Record<string, (v: unknown) => unknown>;
	need: ReadonlySet<string> | null;
};
/** Why a page-facts look-up's inputs are not its key: a request has one look-up. */
const ONE_PER_REQUEST = 'a request has one look-up';

/** The most page loads a process runs for lookups at once: each runs the page's whole server load.
 *  A load its lookup gave up on keeps its place until ogygia's handle has finished answering it. */
export const PAGE_LOOKUPS_AT_ONCE = 8;
/** The most `outside_page_data_unavailable` lines a process says per window; every miss is counted,
 *  and a window with misses not said one by one is summed up in one line once it is over. */
export const PAGE_LOOKUP_LINES_PER_WINDOW = 10;
/** The window `PAGE_LOOKUP_LINES_PER_WINDOW` counts over. */
export const PAGE_LOOKUP_LINES_WINDOW_MS = 60_000;
/** How long after it started a page load for a lookup that has not ended is written off: its place
 *  is freed and it is said, so a process always gets its lookups back. */
export const PAGE_LOOKUP_WRITE_OFF_MS = 60_000;

type Missed = { miss: string };
type Differs = { differs: string; moved: boolean };

const masked_lookup_facts = new WeakSet<PageFacts>();
type Waiter = { enter: (place: Place) => void; gone: () => void };

class Lookups {
	static #held: Lookups | undefined;
	static get(): Lookups {
		return (Lookups.#held ??= new Lookups());
	}
	static reset(): void {
		const held = Lookups.#held;
		Lookups.#held = undefined;
		if (held) held.#life.close();
	}
	readonly #life: Scope = scope();
	readonly #places: Queue<Waiter> = plainQueue<Waiter>({
		name: 'page lookups',
		max: PAGE_LOOKUPS_AT_ONCE,
		start: (waiter, place) => waiter.enter(place),
		stale: (waiter) => waiter.gone(),
		now: clock.mono
	});
	readonly #given_up = new Set<Scope>();
	/** The asks waiting in line for a place, each a child: closed once every place is stuck, so
	 *  each misses at once, as an ask made then does; a new line opens for the asks after. */
	#line: Scope = this.#life.child();
	readonly #said = say();
	readonly #stuck = say();
	#window = { at: -Infinity, lines: 0, misses: 0 };

	#all_given_up(): boolean {
		const holding = this.#places.holding;
		return holding >= PAGE_LOOKUPS_AT_ONCE && this.#given_up.size >= holding;
	}

	/** The miss of an ask while every place is stuck: said once until a place comes back. */
	#stuck_miss(): Missed {
		this.#stuck.once('stuck', () =>
			warn('outside_page_lookups_stuck', {
				at_once: PAGE_LOOKUPS_AT_ONCE,
				write_off_s: PAGE_LOOKUP_WRITE_OFF_MS / 1000
			})
		);
		return {
			miss: `all ${PAGE_LOOKUPS_AT_ONCE} page loads for lookups are still running past their deadline, so no new one was started`
		};
	}

	/** A lookup gave up on its load, which keeps its place. Once that makes every place stuck, the
	 *  asks in line are let go in this same step: no place can free in between. */
	#gave_up(hold: Scope): void {
		this.#given_up.add(hold);
		if (!this.#all_given_up()) return;
		const line = this.#line;
		this.#line = this.#life.child();
		line.close();
	}

	look_up(ask: LookUp, owner: Scope): Promise<PageFacts | Missed | Differs> {
		const places = this.#places;
		if (this.#all_given_up()) return Promise.resolve(this.#stuck_miss());
		const ms = page_facts_policy.deadline;
		const deadline = clock.mono() + ms;
		const call = owner.child();
		const stop = owner.child();
		const in_line = this.#line.child();
		return new Promise((resolve) => {
			let hold: Scope | null = null;
			let ended = false;
			let done = false;
			const settle = (answer: PageFacts | Missed | Differs) => {
				if (done) return;
				done = true;
				in_line.close();
				if (hold) {
					stop.close();
					this.#gave_up(hold);
				}
				call.close();
				resolve(answer);
			};
			const waiter: Waiter = {
				enter: (place) => {
					in_line.close();
					const held = (hold = this.#life.child());
					held.defer(() => {
						this.#given_up.delete(held);
						place.release();
						if (!this.#all_given_up()) this.#stuck.ok('stuck');
					});
					held.timeout(() => {
						warn('outside_page_lookup_written_off', {
							path: ask.page.pathname,
							s: PAGE_LOOKUP_WRITE_OFF_MS / 1000
						});
						held.close();
					}, PAGE_LOOKUP_WRITE_OFF_MS);
					const id = lookup_opened(held);
					call.timeout(
						() => settle({ miss: `the data request took longer than ${ms} ms` }),
						Math.max(0, deadline - clock.mono())
					);
					// oxlint-disable-next-line ogygia/no-silent-failures -- load() never rejects: a rejection is its miss
					void load(ask, owner, { id, signal: stop.signal }).then((answer) => {
						hold = null;
						settle(answer);
						lookup_fetched(id);
					});
				},
				gone: () => {
					if (ended) settle({ miss: 'its request ended first' });
					else if (this.#all_given_up()) settle(this.#stuck_miss());
					else
						settle({
							miss: `${PAGE_LOOKUPS_AT_ONCE} lookups were running and none came free within ${ms} ms`
						});
				}
			};
			in_line.defer(() => places.cancel(waiter));
			call.defer(() => {
				ended = true;
				if (hold) settle({ miss: 'its request ended first' });
				else places.cancel(waiter);
			});
			const free = places.waiting === 0 && places.holding < PAGE_LOOKUPS_AT_ONCE;
			places.push(waiter, free ? undefined : deadline);
		});
	}

	#window_now(): number {
		const now = clock.mono();
		const w = this.#window;
		if (now - w.at < PAGE_LOOKUP_LINES_WINDOW_MS) return now;
		if (w.misses > w.lines)
			warn('outside_page_data_missed', {
				misses: w.misses,
				unsaid: w.misses - w.lines,
				window_s: PAGE_LOOKUP_LINES_WINDOW_MS / 1000,
				ago_s: Math.round((now - w.at) / 1000)
			});
		this.#window = { at: -Infinity, lines: 0, misses: 0 };
		return now;
	}

	missed(path: string, miss: string): void {
		const now = this.#window_now();
		const w = this.#window;
		if (w.misses++ === 0) w.at = now;
		if (w.lines >= PAGE_LOOKUP_LINES_PER_WINDOW) return;
		this.#said.once(path, () => {
			w.lines++;
			warn('outside_page_data_unavailable', { path, miss });
		});
	}

	worked(path: string): void {
		this.#window_now();
		this.#said.ok(path);
	}
}

/** Ends every page lookup this process holds, its line counts and the routes it learned: the next
 *  lookup starts afresh. */
export function reset_page_lookups(): void {
	Lookups.reset();
	PageRoutes.reset();
	KeptFacts.reset();
}

function load(
	{ page, fetch, decoders, need }: LookUp,
	owner: Scope,
	lookup: { id: string; signal: AbortSignal }
): Promise<PageFacts | Missed | Differs> {
	const plan = plan_lookup(page, need);
	return look_up_page(page, fetch, decoders, owner, lookup, plan ?? undefined)
		.catch((e: unknown): Missed => ({
			miss: `the lookup failed (${String((e as Error)?.message ?? e)})`
		}))
		.then((answer) => {
			if (!plan || 'miss' in answer) return answer;
			if (!('differs' in answer)) {
				if (RULES) masked_lookup_facts.add(answer);
				return answer;
			}
			const routes = PageRoutes.get();
			if (answer.moved ? routes.moved(page.pathname, plan.route) : routes.newly_differs(plan.route))
				warn('outside_page_nodes_differ', {
					path: page.pathname,
					why: answer.moved ? `${answer.differs}, a second time` : answer.differs
				});
			return answer;
		});
}

/**
 * Each request's look-up of its page's facts, a flight of one key the request owns: looked up once
 * per request (a failed one is not kept), its answer the page's facts (null: unavailable), its
 * streamed reader let go when the request ends.
 */
const looked_up = request_local((owner: Scope) =>
	flights.keyed<LookUp>()({
		name: 'page facts',
		// one look-up: the request owns this flights, and its page, fetch and decoders are its own
		key: [],
		ignore: {
			page: ONE_PER_REQUEST,
			fetch: ONE_PER_REQUEST,
			decoders: ONE_PER_REQUEST,
			need: ONE_PER_REQUEST
		},
		run: (ask): Promise<PageFacts | null> =>
			owner.closed
				? Promise.resolve(null)
				: Lookups.get()
						.look_up(ask, owner)
						.then((first) =>
							'differs' in first && !owner.closed
								? Lookups.get().look_up({ ...ask, need: null }, owner)
								: first
						)
						.then((answer) => {
							const facts: PageFacts | Missed =
								'differs' in answer ? { miss: answer.differs } : answer;
							const path = ask.page.pathname;
							if (!('miss' in facts)) {
								Lookups.get().worked(path);
								if (facts.route.id !== null) note_page_route(path, facts.route.id);
								return RULES ? check_masked(ask, facts, owner) : facts;
							}
							Lookups.get().missed(path, facts.miss);
							return null;
						})
	})
);

async function check_masked(ask: LookUp, facts: PageFacts, owner: Scope): Promise<PageFacts> {
	const need = ask.need;
	if (!need || !masked_lookup_facts.has(facts) || owner.closed) return facts;
	const missing = [...need].filter((k) => !Object.hasOwn(facts.data, k));
	if (missing.length === 0) return facts;
	const whole = await Lookups.get().look_up({ ...ask, need: null }, owner);
	if ('miss' in whole || 'differs' in whole) return facts;
	for (const k of missing)
		if (Object.hasOwn(whole.data, k))
			note_page_lookup_key_skipped(ask.page.pathname, `page.data.${k}`);
	return facts;
}

/** The answer each request's look-up gave (null: unavailable), held by the request itself: a render
 *  reads what it was answered, not whatever the flight still keeps (#993,
 *  test/render-page-not-kept.test.ts). */
const answered = new WeakMap<Request, PageFacts | null>();

/** The page's facts this request looked up, or undefined. */
function facts_of(request: Request): PageFacts | undefined {
	return answered.get(request) ?? undefined;
}

class LookedUpFacts implements FactsRead {
	readonly #facts: PageFacts;
	#tag: string | null = null;

	constructor(facts: PageFacts) {
		this.#facts = facts;
	}

	get tag(): string {
		const source = this.#facts.source;
		this.#tag ??=
			source === null ? UNNAMED_FACTS : createHash('sha256').update(source, 'utf8').digest('hex');
		return this.#tag;
	}
}

const facts_reads = new WeakMap<PageFacts, FactsRead>();

function facts_read(facts: PageFacts | null | undefined): FactsRead {
	if (!facts) return UNNAMED_READ;
	let read = facts_reads.get(facts);
	if (read === undefined) {
		read = new LookedUpFacts(facts);
		facts_reads.set(facts, read);
	}
	return read;
}

/**
 * The page facts a render in this request reads, named for its cache key: their tag, or
 * {@link UNNAMED_FACTS} when the lookup failed or the facts cannot be named (a render made from them
 * is never kept); null when this request looked nothing up (its renders see no looked-up data).
 */
export function render_page_facts_tag(event: RequestEvent): string | null {
	const request = event.request;
	if (!answered.has(request)) return null;
	return facts_read(answered.get(request)).tag;
}

function note_facts_read(request: Request): void {
	if (!answered.has(request)) return;
	open_reads()?.page(facts_read(answered.get(request)));
}

/**
 * Before an async render root starts: in a request rendering FOR a page, that page's facts, looked
 * up once. `reads_data`: does this render read `page.data` (`null`: unknown here — a remote call
 * looks up, a hole relies on its tree's build answer). `reads_none`: the costlier proof that it reads
 * nothing the lookup gives, asked only in a request rendering for a page that has not looked it up
 * yet (or a rules build has yet to mark). The venue is the request's kind, as Kit and the islands
 * endpoint name it — never whether some per-request state happens to exist.
 */
export function prepare_render_page(
	event: RequestEvent | undefined,
	transport: Transport | undefined,
	reads_data: boolean | null,
	reads_none: (() => boolean) | null = null
): Promise<void> | void {
	if (!event || !renders_for_a_page(event)) return;
	const request = event.request;
	const marks = RULES && look_up_said.get(request) !== 'asked';
	if (!marks && answered.has(request)) return;
	const reads = reads_none?.() ? false : reads_data;
	if (marks) look_up_said.set(request, reads === false ? 'skipped' : 'asked');
	if (!(reads ?? (event as { isRemoteRequest?: boolean }).isRemoteRequest === true)) return;
	if (answered.has(request)) return;
	const page = page_url_of(event);
	if (page === event.url) return;
	const decoders: Record<string, (v: unknown) => unknown> = {};
	for (const name in transport ?? {}) decoders[name] = transport![name].decode;
	const kept = kept_for(event, page, decoders);
	if (kept) {
		answered.set(request, kept);
		return;
	}
	// (STALE only once the request has ended: the render goes on without the facts)
	const need = needs.get(request) ?? null;
	return looked_up(request)
		.get({ page, fetch: event.fetch, decoders, need })
		.then((facts) => {
			answered.set(request, facts === STALE ? null : facts);
		});
}

/**
 * The page a render sees. `snapshot`: what this request's page render recorded, if anything. `null`
 * when there is neither a snapshot nor a request (a render off-request: the caller's empty page).
 */
export function render_page(
	snapshot: PageSnapshot | undefined,
	event: RequestEvent | undefined
): KitPage | null {
	if (!snapshot && !event) return null;
	if (event && renders_for_a_page(event)) {
		// FOR A PAGE: the Referer's page — its looked-up facts, else its url alone
		const request = event.request;
		const facts = facts_of(request);
		const warn = server_ports()?.render_page_warn;
		const url = facts?.url ?? page_url_of(event);
		const unpredicted = RULES && !facts && look_up_said.get(event.request) === 'skipped';
		const need = RULES && facts ? needs.get(request) : undefined;
		const looked =
			facts && warn
				? watched_data(facts, warn)
				: (facts?.data ?? (unpredicted ? unpredicted_data(url.pathname) : {}));
		const data = need ? asked_data(looked, need, url.pathname) : looked;
		const params = facts?.params ?? {};
		const route = facts?.route ?? { id: null };
		return {
			// (its page's url: a read of it is in the render's read set too)
			get url() {
				open_reads()?.page();
				return url;
			},
			get params() {
				if (unpredicted) note_hole_page_read(url.pathname, 'page.params');
				note_facts_read(request);
				return params;
			},
			get route() {
				if (unpredicted) note_hole_page_read(url.pathname, 'page.route');
				note_facts_read(request);
				return route;
			},
			status: 200,
			// (one page's data: a read of it is in the render's read set, plugin/reads.ts)
			get data() {
				note_facts_read(request);
				return data;
			},
			form: null,
			error: null,
			state: {}
		};
	}
	// IN THE PAGE (its recorded snapshot, the live event filling the rest) or ITS OWN
	const snap: PageSnapshot = snapshot ?? {};
	return {
		url: snap.url?.href ? new URL(snap.url.href) : event?.url,
		params: snap.params ?? event?.params ?? {},
		route: snap.route ?? { id: event?.route.id ?? null },
		status: snap.status ?? 200,
		data: snap.data ?? {},
		form: snap.form ?? null,
		error: snap.error ?? null,
		state: {}
	};
}

/** Reads a component makes without meaning a page key (Svelte, devalue, a thenable check). */
const NOT_A_KEY: ReadonlySet<string> = new Set([
	'then',
	'toJSON',
	'constructor',
	'valueOf',
	'toString',
	'$$typeof',
	'nodeType'
]);
const warned_keys = new WeakMap<PageFacts, Set<string>>();

function unpredicted_data(path: string): Record<string, unknown> {
	return new Proxy({} as Record<string, unknown>, {
		get(target, key, receiver) {
			if (typeof key === 'string' && !NOT_A_KEY.has(key))
				note_hole_page_read(path, `page.data.${key}`);
			return Reflect.get(target, key, receiver);
		}
	});
}

function asked_data(
	data: Record<string, unknown>,
	need: ReadonlySet<string>,
	path: string
): Record<string, unknown> {
	return new Proxy(data, {
		get(target, key, receiver) {
			if (typeof key === 'string' && !NOT_A_KEY.has(key) && !need.has(key))
				note_hole_page_read(path, `page.data.${key}, which its request did not ask for`);
			return Reflect.get(target, key, receiver);
		}
	});
}

/**
 * DEV: a render for a page reading a `page.data` key the page's server loads did not produce — most
 * often one a UNIVERSAL load (`+page.ts` / `+layout.ts`) makes, which exists only inside a full page
 * render. Said once per key, naming it, instead of rendering `undefined` silently (a header that
 * comes out "signed out" with no error anywhere).
 */
function watched_data(facts: PageFacts, say: (message: string) => void): Record<string, unknown> {
	return new Proxy(facts.data, {
		get(target, key, receiver) {
			if (typeof key === 'string' && !NOT_A_KEY.has(key) && !(key in target)) {
				let seen = warned_keys.get(facts);
				if (!seen) warned_keys.set(facts, (seen = new Set()));
				if (!seen.has(key)) {
					seen.add(key);
					say(line('outside_page_data_key', { path: facts.url.pathname, key }));
				}
			}
			return Reflect.get(target, key, receiver);
		}
	});
}

type Minted = { version: string; kept: Omit<KeptPage, 'browser' | 'stamp'> | null };
const minted = new WeakMap<Request, Minted>();
const responded = new WeakMap<Request, { event: RequestEvent; headers: Headers }>();
const began = new WeakMap<Request, number>();

/**
 * A HOLE'S ADDRESS NAMES ITS PAGE: the call (id + props) and the page facts its tree renders from.
 * A region refreshed after the page's data changed (a locale saved) re-mints its holes with a new
 * version, so each fetches its new answer; a refresh that changed nothing keeps the address and the
 * answer it has. The version of this request's page: its looked-up facts (a render for a page) or
 * its recorded snapshot (in the page), as a keyed tag (`facts_version`) made once per request; `''`
 * when there is no data. On a route whose page views keep their facts ({@link keeps_facts}) the tag
 * is of their devalue text (with the app's `transport`), and a page view that mints one keeps that
 * text for its holes. Elsewhere, and for data devalue cannot write (a function, a streamed
 * promise), it is of their JSON, and nothing is kept.
 */
export function render_page_version(
	event: RequestEvent | undefined,
	snapshot: PageSnapshot | undefined,
	transport?: Transport
): string {
	if (!event) return '';
	const request = event.request;
	const for_a_page = renders_for_a_page(event);
	if (for_a_page) note_facts_read(request);
	const known = minted.get(request);
	if (known !== undefined) return known.version;
	const facts = for_a_page ? facts_of(request) : undefined;
	const data = for_a_page ? facts?.data : snapshot?.data;
	if (!data || typeof data !== 'object') return '';
	const route_id = for_a_page
		? (facts?.route.id ?? null)
		: (snapshot?.route?.id ?? event.route?.id ?? null);
	let text: string | null | undefined;
	let kind: FactsKind = 'json';
	let dates = '';
	if (keeps_facts(route_id)) {
		const plain = plain_facts(data);
		text = plain?.text ?? null;
		dates = plain?.dates ?? '';
		kind = 'plain';
		if (text === null) {
			const encoders: Record<string, (v: unknown) => unknown> = {};
			for (const name in transport ?? {}) encoders[name] = transport![name].encode;
			try {
				text = devalue_text(data, encoders);
				kind = 'devalue';
				// oxlint-disable-next-line ogygia/no-silent-failures -- data devalue cannot write (a function, a promise): named by its JSON below, nothing kept
			} catch {}
		}
	}
	if (text === null || text === undefined)
		try {
			text = JSON.stringify(data);
			kind = 'json';
			// oxlint-disable-next-line ogygia/no-silent-failures -- a value JSON cannot write (a cycle, a bigint): no version, the address is the call alone
		} catch {}
	// (no data yet — a hole minted before the page recorded its snapshot — is not remembered)
	if (text === null || text === undefined) return '';
	const m: Minted = {
		version: facts_version(text, kind, dates),
		kept:
			for_a_page || kind === 'json'
				? null
				: page_kept(event, snapshot!, route_id, text, kind, dates)
	};
	minted.set(request, m);
	if (responded.has(request)) keep_minted(request);
	return m.version;
}

function keeps_facts(id: string | null): boolean {
	return id !== null && server_ports()?.render_page_nodes?.[id]?.universal === false;
}

function page_kept(
	event: RequestEvent,
	snap: PageSnapshot,
	id: string | null,
	text: string,
	kind: KeptPage['kind'],
	dates: string
): Omit<KeptPage, 'browser' | 'stamp'> {
	return { text, kind, dates, route: { id }, params: { ...(snap.params ?? event.params) } };
}

/**
 * A request begins. A write (a method that may change what the server holds, but the holes' own
 * batch, which only reads) puts every page view its browser kept out of date, now and again when it
 * ends: the returned function, called once the response is made. Any other request notes the write
 * world now: a page render keeps its facts as of then.
 */
export function page_facts_began(event: RequestEvent): (() => void) | null {
	const request = event.request;
	const method = request.method;
	if (
		method === 'GET' ||
		method === 'HEAD' ||
		method === 'OPTIONS' ||
		is_islands_endpoint(event.url.pathname)
	) {
		began.set(request, KeptFacts.get().now());
		return null;
	}
	const kept = KeptFacts.get();
	const browser = browser_of(request.headers, unwatched_address(event));
	kept.wrote(browser);
	return () => kept.wrote(browser);
}

/**
 * A page request's response is made (`headers`: its headers, with the cookies it sets; `status`:
 * its status): the page version its render minted, if any, keeps its facts for the holes the same
 * browser asks for next. A version minted later in the response (a late region) keeps them when it
 * is minted. Only a 2xx page keeps them: an error page's data is not what its holes' lookup gives.
 */
export function page_responded(event: RequestEvent, headers: Headers, status: number): void {
	if (status < 200 || status > 299) return;
	responded.set(event.request, { event, headers });
	keep_minted(event.request);
}

function keep_minted(request: Request): void {
	const m = minted.get(request);
	const out = responded.get(request);
	const stamp = began.get(request);
	if (!m?.kept || !out || stamp === undefined) return;
	const { event, headers } = out;
	const jar = jar_after(
		cookie_jar(Headers.prototype.get.call(request.headers, 'cookie')),
		headers.getSetCookie()
	);
	const address = unwatched_address(event);
	const visitor = visitor_of(jar, request.headers, address);
	KeptFacts.get().keep(facts_address(visitor, event.url, m.version), {
		...m.kept,
		browser: browser_of(request.headers, address),
		stamp
	});
}

function kept_version(event: RequestEvent): string | null {
	const request = event.request;
	const version = asked_versions.get(request) ?? null;
	let venue: 'hole' | 'batch' | 'remote' = request.method === 'POST' ? 'batch' : 'hole';
	if ((event as { isRemoteRequest?: boolean }).isRemoteRequest === true) venue = 'remote';
	return KEPT_FACTS_READ.decide({ venue, version: version ? 'one' : 'none' }) ? version : null;
}

function left_out(plan: NodeMask): readonly string[] | null {
	const leaf = plan.nodes[plan.nodes.length - 1];
	if (leaf === null || leaf === true) return null;
	for (let i = 0; i < plan.nodes.length - 1; i++) {
		const node = plan.nodes[i];
		if (node === true) return null;
		if (node !== null && node.some((k) => leaf.includes(k))) return null;
	}
	return leaf;
}

function every_key_listed(nodes: NodeMask['nodes'], data: Record<string, unknown>): boolean {
	const listed = new Set<string>();
	for (const node of nodes) if (node !== null && node !== true) for (const k of node) listed.add(k);
	for (const key in data) if (!listed.has(key)) return false;
	return true;
}

function kept_for(
	event: RequestEvent,
	page: URL,
	decoders: Record<string, (v: unknown) => unknown>
): PageFacts | undefined {
	const version = kept_version(event);
	if (version === null) return;
	const request = event.request;
	const jar = cookie_jar(Headers.prototype.get.call(request.headers, 'cookie'));
	const visitor = visitor_of(jar, request.headers, unwatched_address(event));
	const kept = KeptFacts.get().at(facts_address(visitor, page, version));
	if (!kept) return;
	const plan = plan_lookup(page, needs.get(request) ?? null);
	let drop: readonly string[] | null = [];
	if (plan !== null) drop = plan.route === kept.route.id ? left_out(plan) : null;
	if (drop === null) return;
	const nodes = server_ports()?.render_page_nodes?.[kept.route.id ?? '']?.nodes;
	const listed = nodes !== undefined && !nodes.includes(true);
	try {
		const data = (
			kept.kind === 'plain'
				? revive_dates(JSON.parse(kept.text), kept.dates)
				: devalue_parse(kept.text, decoders)
		) as Record<string, unknown>;
		if (listed && !every_key_listed(nodes, data)) return;
		for (const key of drop) delete data[key];
		const route = { id: kept.route.id };
		const params = { ...kept.params };
		const named = JSON.stringify([kept.kind, kept.dates, route, params, plan?.mask ?? '']);
		const source = ['ogygia:kept', named, kept.text];
		return { url: new URL(page.href), params, route, data, source: source.join('\n') };
		// oxlint-disable-next-line ogygia/no-silent-failures -- a transport decoder that throws on the kept text: the hole looks its page up
	} catch {
		return;
	}
}

const reads_now = (request: Request): Reads => open_reads() ?? request_facts(request).reads;

/**
 * An island rendering FOR a page asks for the `page.data` keys its client reads (Region.svelte's
 * record, the build's answer): kept in the read set of the render it is in, for that answer's
 * facts. `true` when the request renders for a page — the ask is this model's, never a page
 * render's snapshot. A `seed` given as a function is worked out only then.
 */
export function note_render_page_ask(
	event: RequestEvent,
	seed: SeedAsk | (() => SeedAsk)
): boolean {
	if (!renders_for_a_page(event)) return false;
	const ask = typeof seed === 'function' ? seed() : seed;
	if (ask !== false) reads_now(event.request).ask(ask);
	return true;
}

/**
 * ONE PAGE, NOT TWO: what an answer rendered FOR a page carries — the looked-up `page.data` keys its
 * own islands read (another hole's in the same batch are not its), so they hydrate against the
 * values their HTML was rendered from (the runtime merges them into the page store: seeds.ts). `''`
 * when no island in it reads the page, the page was not looked up, or a value does not serialize (a
 * still-streaming promise).
 */
export function render_page_facts_script(
	event: RequestEvent | undefined,
	transport: Transport | undefined
): string {
	if (!event || !renders_for_a_page(event)) return '';
	const facts = facts_of(event.request);
	const keys = reads_now(event.request).pageKeys;
	if (!facts || !keys) return '';
	note_facts_read(event.request);
	const encoders: Record<string, (v: unknown) => unknown> = {};
	for (const name in transport ?? {}) encoders[name] = transport![name].encode;
	try {
		// (devalue output is `<`-safe by itself: no second pass for the script element)
		return `<script type="${PAGE_FACTS_SCRIPT_TYPE}">${devalue_text(shape_page_data(facts.data, keys), encoders)}</script>`;
		// oxlint-disable-next-line ogygia/no-silent-failures -- as said above, a value that does not serialize ships no facts
	} catch {
		return '';
	}
}

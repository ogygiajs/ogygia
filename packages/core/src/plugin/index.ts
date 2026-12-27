/**
 * `ogygia/plugin` — the SERVER realm of a plugin (its performance rules: internal/notes/packages.md).
 *
 * A plugin package exports `./server`; its default export is `defineServer({ … })`. The build finds
 * it by the plugin's name and imports it statically into the server bundle. Every hook gets a
 * context scoped to its moment: `app` once per server process (`setup`), `ctx` per request.
 *
 *   export default defineServer<Options, State>({
 *     setup(app) { … },                       // once: app.options, app.notify, app.ask, app.facts()
 *     state: () => ({ … }),                   // fresh per request: ctx.state
 *     handle(ctx, next) { return next(); },   // AROUND: wraps the whole request, like Kit's handle
 *     async page(ctx) { … },                  // FIRST: a Response answers the page request
 *     async response(ctx, res) { … },         // SEQUENTIAL: a Response replaces the page's
 *     done(ctx) { … },                        // PARALLEL: the request's end, always
 *     pass(event) { … },                      // the app's own pass over the HTML (one plugin's)
 *     invalidate(tags) { … }                  // a SHARED hook: anyone calls app.notify.invalidate()
 *   });
 *
 * First-party only until the ports settle (user ruling, 2026-10-31). Pure helpers that need no
 * context live in `ogygia/plugin/utils`.
 */
import type { RequestEvent } from '@sveltejs/kit';
import type { ResolveOptions } from '../kit-handle.ts';
import type { CapabilityDeny } from './capability.ts';
import type { RequestFacts } from './facts.ts';
import type { Ask, Notify, ServerHooks } from './hooks.ts';
import type { DevtoolsEventInput } from '../contract/events.ts';
import type { Scope } from '@ogygia/machine';
import type { Reads } from './reads.ts';
import type { Carrier, VaryOwner, VaryStores, ViewsIngest } from './vary.ts';
import type { ChainKind, Visitor } from '../server/request-model.ts';

// Kit's handle types, the same on SvelteKit 2 and 3 (kit-handle.ts)
export type { Handle, ResolveOptions } from '../kit-handle.ts';
export type { EdgeKey, Grant, RequestFacts } from './facts.ts';
export type { Reads } from './reads.ts';
export { ownerHandle } from './owners.ts';
export type { VaryOwnerHandle, VidMint } from './owners.ts';
export type { ChainKind, Visitor } from '../server/request-model.ts';
export type {
	BackendCaps,
	Carrier,
	EdgeSource,
	PersistLine,
	View,
	EdgeHit,
	ViewsIngest,
	EvictSel,
	Got,
	MetaStore,
	NotWritten,
	PutOptions,
	Resource,
	Ticket,
	VaryBackend,
	VaryEntry,
	VaryOwner,
	VaryReads,
	VaryStore,
	VaryStores,
	Walk
} from './vary.ts';
export type { ServerHooks } from './hooks.ts';
export type { DevtoolsEventInput } from '../contract/events.ts';

/** The server process, as one plugin sees it (handed to `setup`, and on every `ctx.app`). */
export interface ServerApp<Options = undefined> {
	/** The plugin's name (its package name). */
	readonly name: string;
	/** The options the app gave the plugin in vite.config (JSON). */
	readonly options: Options;
	/** Call a shared hook on every plugin that has it. */
	readonly notify: Notify;
	/** Ask a shared hook: the first answer that is not `undefined`, in plugin order. */
	readonly ask: Ask;
	/** A request's facts (made on first touch) — for the plugin's own code outside a hook. */
	facts(request: Request): RequestFacts;
	/** The facts of the request the running code belongs to (a load, a render), or null outside one. */
	current(): RequestFacts | null;
	/** A per-visitor read by `request`'s code (a flag decided for its visitor): it lands in the read
	 *  set of the render running now and in the request's (`facts.reads`), so no cache keeps that
	 *  render for another visitor. The first reason names it. */
	perVisitor(request: Request, reason: string): void;
	/** Note `event`'s personal reads from now on (a cookie, a personal header or the headers whole, a
	 *  `locals` value that is not its default, the client address, per-request `platform` data, a
	 *  `fetch` that carries the visitor's cookies) the same way. Once per request. */
	observeReads(event: RequestEvent): void;
	/** Sign `message` with the app's region key (HMAC) in this plugin's own domain: a capability only
	 *  this app can mint, which never checks for another plugin or as a region capability. */
	sign(message: string): string;
	/** Check a signature `sign` made (constant-time). */
	verify(message: string, signature: string): boolean;
	/** The refusal ogygia's own endpoints answer a bad signature with: a 403 no cache keeps, saying
	 *  why (`x-ogygia-deny`) and naming the key it checked with (`x-ogygia-key`, its fingerprint). */
	deny(why: CapabilityDeny): Response;
	/** Signed capabilities for an endpoint the plugin serves, held to the rules of region holes. */
	readonly capability: PluginCapabilities;
	/** Record a server-realm event into the current request's devtools stream (a no-op unless
	 *  devtools is on for that browser). */
	devtools(event: DevtoolsEventInput): void;
	/** Keeps `work` alive past the response of the request the running code belongs to: it is handed
	 *  to the platform's `waitUntil` when there is one. Outside a request, or on a platform without
	 *  one, it runs on in the process. Never throws. An outbox's `waitUntil`. */
	keepAlive(work: Promise<unknown>): void;
	/** Warn once per message (of the last 1024 said), prefixed with the plugin's name. */
	warn(message: string): void;
	/** The visitor of `request`'s chain, unobserved: a verified hop's claims under a federation
	 *  forward; else the app's `visitor` called once at its root; nobody for a stranger. */
	visitor(request: Request): Visitor | undefined;
	/** The browser id, `og-vid`, owned by core's `browser:` owner. Read unobserved; minted on first
	 *  ask and persisted at the answer with `Path=/; Max-Age=400 days; HttpOnly; SameSite=Lax;
	 *  Secure` (not in dev). Never mints in a forward, stranger or warm chain (a forward under a hop
	 *  reads the hop's `vid`; undefined otherwise).
	 *  Nothing mints unless an owner asks, so an app without such a plugin sends no new cookie. */
	browserId(request: Request): string | undefined;
	/** The root of `request`'s chain, how it relates to it, and the chain's id (the edge's `og-rid`
	 *  when the edge proof holds, else core's). */
	requestOrigin(request: Request): { root: Request; kind: ChainKind; id: string };
	/** `child` is made on behalf of `parent`: a federation forward, or a public hole's stranger
	 *  render. `hop`: a forward's verified hop claims; under it they are the chain's visitor, and
	 *  their `vid` its browser id. */
	linkRequest(child: Request, parent: Request, kind: 'forward' | 'stranger', hop?: Visitor): void;
	/** Notes a vary into the read set of `request` (and every set around it). */
	vary(request: Request, name: string, value?: string): void;
	/** The read set of `request` so far. */
	reads(request: Request): Reads;
	/** The owner of `name` recomputes it for `request`, unobserved; with its carrier. */
	recompute(request: Request, name: string): Promise<{ value?: string; carrier?: Carrier }>;
	/** The request inputs under which the owner of `name` recomputes `value` (its `inputs`), for a
	 *  refresh or a warm render a store makes itself; undefined when they cannot be made. */
	inputs(
		name: string,
		value: string
	):
		| { cookies?: Readonly<Record<string, string>>; headers?: Readonly<Record<string, string>> }
		| undefined;
	/** A keyed vary's `og-vary` member as the answer writes it, and its source hash (the `x` an
	 *  edge proves its key with); undefined when no owner keys it. */
	edgeMember(name: string): { member: string; hash: string } | undefined;
	/** The epoch ms at which the owner of `name` says `value` may stop holding on its own (its
	 *  `changesAt`), or Infinity: a store caps a page's life at the earliest of its walk's. */
	changesAt(name: string, value: string): number;
	/** The owners' persist lines for `request`, asked before its answer is built: the answer then
	 *  writes these same lines, and `facts.persisted` holds them from now on. A store that must not
	 *  keep a render whose answer persists state asks here, after its own state is set. */
	persisted(request: Request): RequestFacts['persisted'];
	/** The islands endpoint's path (`handle({ endpoint })`). */
	endpoint(): string;
	/** An owner learned that these varies' values may have changed: every vary store evicts the
	 *  leaves tagged with them. */
	varyChanged(owner: VaryOwner, names: readonly string[]): Promise<void>;
	/** The Kit event of a request's root. */
	eventOf(request: Request): RequestEvent | undefined;
	/** `work` with no read noted anywhere. */
	unobserved<T>(work: () => T): T;
	/** An owner's state changed after `persist` ran for this answer: said once per route,
	 *  production too (`state_after_answer`). */
	lateState(request: Request, owner: VaryOwner, what: string): void;
	/** The app's vary stores: the region render cache and the page store share one. */
	readonly stores: VaryStores;
	/** Views from the CDN's logs: the page store's receiver hands each delivery's edge hits to
	 *  `views.ingest`, in process. */
	readonly views: ViewsIngest;
	/** The request's owner: closed when its answer ends. */
	requestScope(request: Request): Scope;
	/** Kit's `building`: the process is prerendering. */
	building(): boolean;
	/** The request carries `authorization`, or a cookie no owner owns that `vary.cookies` does not
	 *  list and `vary.inert` does not name: no store keeps or serves its answer. */
	credentialed(request: Request): boolean;
	/** The URL's query split by `vary.query`: the listed parameters, sorted (part of the resource),
	 *  and the names of the rest. */
	listedQuery(url: URL): { listed: [string, string][]; unlisted: string[] };
	/** Every parameter `vary.query` lists, sorted: what a check reads when the URL cannot show it
	 *  (an edge strips the parameter before origin sees the request). */
	listedQueryNames(): readonly string[];
}

/** The page store, as `ogygia.handle({ postrender })` takes it: a server plugin with the vary
 *  owners it brings. Core imports nothing from the package that makes it. */
export interface PostrenderPlugin extends ServerPlugin<unknown, unknown> {
	/** The plugin's name, for its messages. */
	readonly name?: string;
	readonly owners?: readonly VaryOwner[];
}

/**
 * A capability URL for an endpoint the plugin serves (a hole the browser fetches later), held to the
 * rules of the app's own region holes: the same lifetime, expiry in unix seconds, and the same answer
 * once one has expired, so the runtime renews it the way it renews a region hole. The URL carries the
 * plugin's own fields first, then `exp` and `sig`.
 */
export interface PluginCapabilities {
	/** Sign a capability minted now: its `exp` (long on a page a plugin may store or a shared cache
	 *  keeps, else the app's `ttl`), the `sig` over `message(exp)`, and `k`, the signing key's
	 *  fingerprint. The URL carries all three as params of those names: another deployment then
	 *  refuses it as `foreign-key`, not as a bad signature. */
	mint(message: (exp: string) => string): { exp: string; sig: string; k: string };
	/** Check a request for a capability `mint` made, by its URL's `exp` and `sig` (with `renew=1`, the
	 *  runtime's one retry of an expired one), charging the visitor's region budgets as a region hole
	 *  does (the probe before the signature, the render after). Refused: the response to answer with,
	 *  the 403 or 429 a region request gets. Accepted: headers to send with the answer (a renewal's
	 *  carry the fresh URL). */
	open(event: RequestEvent, message: (exp: string) => string): CapabilityOpened;
}

/** What `capability.open` decided. */
export type CapabilityOpened =
	| { ok: true; headers: Record<string, string> }
	| { ok: false; response: Response };

/** One request, as one plugin sees it. */
export interface RequestContext<Options = undefined, State = undefined> {
	/** Kit's own event, untouched. */
	readonly event: RequestEvent;
	/** The decoded pathname. */
	readonly path: string;
	/** This request renders on behalf of a page it is not (a remote function call, the islands
	 *  endpoint): its URL may be that page's, but it is not a request for the page. */
	readonly forPage: boolean;
	/** This plugin's per-request state, from its `state()`. */
	readonly state: State;
	readonly options: Options;
	readonly app: ServerApp<Options>;
	/** The request's shared facts. */
	readonly facts: RequestFacts;
	/** This request's value for a key this plugin claimed inside Kit's `config` page option
	 *  (`b.routeConfig(key)`: `export const config = { <key>: … }` on a Kit page or layout, merged the
	 *  way Kit merges it, or a programmatic router's `config`), or `undefined` when nothing declares it. */
	routeConfig(key: string): unknown;
	/** Render one signed hole in place, with this request's event (its cookies ride in): the hole's
	 *  HTML, or null when it cannot render now (the stored fallback stays, the browser fetches). */
	renderHole(endpoint: string): Promise<string | null>;
	/** Name the first reason this render is per-visitor (later reasons do not replace it). */
	perVisitor(reason: string): void;
}

type MaybePromise<T> = T | Promise<T>;

/** A request as an AROUND hook sees it: before anything is decided about it. */
export interface HandleContext<Options = undefined> {
	/** Kit's own event, untouched. */
	readonly event: RequestEvent;
	readonly options: Options;
	readonly app: ServerApp<Options>;
}

/** A plugin's server half: lifecycle hooks plus any shared hooks it implements. */
export type ServerPlugin<Options = undefined, State = undefined> = Partial<ServerHooks> & {
	/** Once, when the server starts. */
	setup?(app: ServerApp<Options>): void;
	/** Fresh per-request state, handed back on `ctx.state`. */
	state?(): State;
	/**
	 * AROUND — the whole request, shaped like Kit's `handle`: `next()` runs the rest (the later plugins'
	 * `handle`, then ogygia) and returns its response; return it, or your own. The first plugin's is the
	 * outermost. `next(options)` passes Kit `resolve()` options: a `transformPageChunk` sees the finished
	 * document, after ogygia's own. Most plugins want the stages below instead; this is for what must
	 * wrap everything (a profiler timing the render, serving its own UI).
	 */
	handle?(
		ctx: HandleContext<Options>,
		next: (options?: ResolveOptions) => Promise<Response>
	): MaybePromise<Response>;
	/** FIRST — every request, before anything else in the handle (above the page / hole split).
	 *  A Response answers it. */
	request?(ctx: RequestContext<Options, State>): MaybePromise<void | Response>;
	/** FIRST — a PAGE request (not a hole, not a page-facts lookup), before Kit renders it. A
	 *  Response answers it (a stored copy). */
	page?(ctx: RequestContext<Options, State>): MaybePromise<void | Response>;
	/** SEQUENTIAL — the page's response, before it streams out. A Response replaces it. */
	response?(ctx: RequestContext<Options, State>, response: Response): MaybePromise<void | Response>;
	/** PARALLEL — the request's end, always (an answered, failed or streamed request included). Must
	 *  not throw. Work it leaves running that must finish (a send) it returns: the platform's
	 *  `waitUntil` keeps it alive past the response when there is one, and otherwise it runs on by
	 *  itself (a long-running server keeps it alive). The response never waits for it. A failure in
	 *  it never fails the request: say what went wrong yourself. */
	done?(ctx: RequestContext<Options, State>): void | Promise<void>;
	/** The app's own pass over the HTML this request sends (a web-component server render), or
	 *  nothing when it has none. Asked whenever ogygia needs to know; the first plugin to answer owns
	 *  it. Sync: a lookup, never work. */
	pass?(event: RequestEvent): HtmlPass | undefined;
};

/** An app's own pass over the HTML ogygia sends (`ServerPlugin.pass`). */
export interface HtmlPass {
	/** A document, one chunk at a time as Kit hands them out, in order. `csr`: Kit hydrates the
	 *  page; `answer`: the router fetched it, so it is rendered as an answer; `head` / `body`: the
	 *  chunk carries `</head>` / `</body>`; `done`: the last chunk. Out: the chunk's HTML, what goes
	 *  before `</head>` (read when `head`), and what goes first before `</body>` (read when `body`),
	 *  in the document's one assembly. */
	document(
		html: string,
		page: { csr: boolean; answer: boolean; head: boolean; body: boolean; done: boolean }
	): Promise<{ html: string; head: string; body: string }>;
	/** A region answer (a hole, a batched hole, a lake remount), fully assembled. */
	region(html: string): Promise<string>;
	/** What the pass has left undone so far, the first named (a cancelled request, an element it
	 *  could not render), or null when the HTML it gave back is whole. A cut answer still goes out,
	 *  but is never kept. */
	cut?(): string | null;
}

/** Typed identity: a plugin's server half. */
export function defineServer<Options = undefined, State = undefined>(
	plugin: ServerPlugin<Options, State>
): ServerPlugin<Options, State> {
	return plugin;
}

/** Stamped into a document served FROM a store (not the render that just happened): the browser
 *  runtime then treats `render: 'live'` lakes as stale on first mount and revalidates them. */
export const STORED_DOCUMENT_META = '<meta name="ogygia-stored" content="hit">';

// ── region values a plugin's server code makes
/** A region value holding finished HTML (rendered as-is, no island); and `region(Component, props)`
 *  itself (the same as `ogygia`'s, without loading the whole front door). */
export { og_html_region as htmlRegion, region } from '../region.ts';

// ── route config a programmatic router declares
/** A programmatic router (a `routes()` table answering inside the handle) joins the route-config
 *  lookup: for a pathname it claims, its matcher answers the route's merged `config`
 *  (`ctx.routeConfig(key)`). Keyed: registering the same key again REPLACES the stale matcher (dev
 *  re-evaluates the table). */
export { register_route_config as registerRouteConfig } from './routes.ts';
export type { RouteConfig, RouteConfigMatcher } from './routes.ts';

// ── late regions: a region that resolves after the document flushed, down the same response
/** Arm THIS request's late-region capture before a render that will deliver late chunks: a
 *  `<Region of={promise}>` then registers its promise and wraps its placeholder in a slot. */
export { open_late_scope as openLateScope } from '../late-region-registry.ts';
/** Drain THIS request's registered late regions (after the render): `{ id, promise }` per slot, or
 *  null when none registered. Draining clears the list. */
export { take_late_regions as takeLateRegions } from '../late-region-registry.ts';
export type { LateRegion } from '../late-region-registry.ts';
/** The late wire: `lateSlot(id, html)` is the swappable slot, `lateChunk(id, html)` one later state
 *  for it, `LATE_BOOT_SCRIPT` the inline head script that swaps chunks in as the document parses. */
export {
	late_slot as lateSlot,
	late_chunk as lateChunk,
	LATE_BOOT_SCRIPT
} from '../server/late-wire.ts';

import { REGION_BRAND } from '../region-brand.ts';
import type { DeferredRegion } from '../region.ts';

/** A deferred region value whose HTML the browser fetches from `url` (a capability the plugin minted,
 *  `''` for an inert one). HTML only: whatever islands the answer carries wake themselves. */
export function deferredRegion(id: string, url: string): DeferredRegion {
	return { [REGION_BRAND]: true, kind: 'deferred', id, props: {}, url, module: '' };
}

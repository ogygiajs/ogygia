/**
 * THE REQUEST MODEL: who a request is, the chain it belongs to, the browser id, and the answer
 * path every answer passes (hooks.ts `owned()`).
 *
 * - A request and the requests made on its behalf (a federation forward, a public hole's stranger
 *   render) form one chain (`linkRequest`); everything per visitor is resolved once per chain, at
 *   its root.
 * - The visitor is the app's `visitor(event)`, called once per chain, unobserved; for a stranger it
 *   is nobody. App code reads it with `visitor(event)` from `ogygia/server`, an observed read
 *   (vary `visitor:`, per visitor).
 * - The browser id (`og-vid`) is core's `browser:` owner's: minted on the first ask in a chain of
 *   its own, only when the app's `VidMint` rule holds, and persisted at the answer. Nothing mints
 *   unless an owner asks, so an app without such a plugin sends no new cookie.
 * - The answer. Core calls each owner's `persist` once per answer, when it builds the answer's
 *   headers, on every answer path, page store hits included, and then for its own headers. Then
 *   the verdict (server/verdict.ts), and the owners' headers appended after it.
 *   A state change after the answer left cannot be sent: core says `state_after_answer`, never
 *   dropping it silently.
 *
 * One global slot: a plugin package and core may load two copies of this module.
 */
import { clock, random, say, slot as shared, type Run, type Scope } from '@ogygia/machine';
import type { RequestEvent } from '@sveltejs/kit';
import { warn } from '../messages/server.ts';
import { facts_of, type Grant, type RequestFacts } from '../plugin/facts.ts';
import {
	current_registry,
	request_cookies,
	VID_COOKIE,
	VID_DAYS,
	type OwnerRegistry,
	type VidMint
} from '../plugin/owners.ts';
import { note_vary, type Reads } from '../plugin/reads.ts';
import { body_unread, request_scope } from '../plugin/request-scope.ts';
import type { Carrier, PersistLine, VaryOwner } from '../plugin/vary.ts';
import { app_stores } from './app-stores.ts';
import { cookie_line } from './cookie-line.ts';
import { unobserved } from './read-trace.ts';
import { note_answer, note_keyed_public_narrowed } from './rules.ts';
import { PAGE_STORE_NAME, ViewIngest, watch_view } from './view.ts';
import {
	app_said,
	core_writes,
	keyed_from,
	proved_by,
	seconds_until,
	source_hash,
	vary_member,
	VERDICT,
	write_verdict,
	type KeyedFrom,
	type KeyedVary,
	type VerdictAsk
} from './verdict.ts';

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

/** The app's claims about the person. `sub`: a signed-in user. `bot`: the request is a crawler or
 *  monitor; it is bucketed like anyone, but its views are never exposures. The browser id is never
 *  the app's: it is core's `og-vid`. */
export type Visitor = Record<string, unknown> & { sub?: string; bot?: boolean };

/** What the app's `visitor` function is given: the root request of the chain, with Kit's parts. */
export interface VisitorEvent {
	readonly request: Request;
	readonly url: URL;
	readonly cookies: RequestEvent['cookies'];
	readonly locals: App.Locals;
}

/** How a request relates to the root of its chain. */
export type ChainKind = 'self' | 'forward' | 'stranger';

/** One handle's request model: its registry and the options it was made with. */
export interface HandleModel {
	readonly registry: OwnerRegistry;
	readonly visitor: ((event: VisitorEvent) => Visitor | null | undefined) | undefined;
	readonly vid: VidMint;
	/** A minted `og-vid` line carries `Secure` (not in dev). */
	readonly secure: boolean;
	/** Takes out what the handle started (its page store's plugin) when another handle replaces it. */
	readonly leave?: () => void;
}

type Vid = { value: string | undefined; minted: boolean };
/** A request made on behalf of another; a forward under a verified hop carries the hop's claims. */
type Link = { parent: Request; kind: 'forward' | 'stranger'; hop?: Visitor };
type AnswerStates = { open: {}; answered: {} };
const answer_steps = { open: ['answered'], answered: [] } as const;
const ANSWER = $machine<AnswerStates>()({ name: 'answer', initial: 'open', steps: answer_steps });
type Answer = Run<AnswerStates, typeof answer_steps>;

interface ModelSlot {
	current: HandleModel | null;
	links: WeakMap<Request, Link>;
	events: WeakMap<Request, RequestEvent>;
	visitors: WeakMap<Request, { v: Visitor | undefined }>;
	ids: WeakMap<Request, string>;
	vids: WeakMap<Request, Vid>;
	answers: WeakMap<Request, Answer>;
	ingest: ViewIngest | null;
}
const slot = shared<ModelSlot>({
	name: 'ogygia.request-model',
	version: 1,
	make: () => ({
		current: null,
		links: new WeakMap(),
		events: new WeakMap(),
		visitors: new WeakMap(),
		ids: new WeakMap(),
		vids: new WeakMap(),
		answers: new WeakMap(),
		ingest: null
	})
});

/** The request model of the handle made last, or null before any. */
export function current_model(): HandleModel | null {
	return slot.current;
}

/** Core only (hooks.ts): the handle's model becomes the app's, with its registry. */
export function install_model(model: HandleModel): void {
	const before = slot.current;
	slot.current = model;
	model.registry.install();
	if (before !== null && before !== model) before.leave?.();
}

// ── chains ───────────────────────────────────────────────────────────────────────────────────────

/** `child` is made on behalf of `parent`: a federation forward, or a public hole's stranger render.
 *  `hop`: a forward's verified hop claims, which are the visitor of every request under it. */
export function link_request(
	child: Request,
	parent: Request,
	kind: 'forward' | 'stranger',
	hop?: Visitor
): void {
	if (child === parent) return;
	slot.links.set(
		child,
		kind === 'forward' && hop !== undefined ? { parent, kind, hop } : { parent, kind }
	);
}

/** The claims of the nearest verified hop `request` was forwarded under, or undefined. */
function hop_of(request: Request): Visitor | undefined {
	for (let link = slot.links.get(request); link !== undefined; link = slot.links.get(link.parent)) {
		if (link.kind === 'stranger') return undefined;
		if (link.hop !== undefined) return link.hop;
	}
	return undefined;
}

/** The root of `request`'s chain and how it relates to it (a stranger anywhere on the way makes it
 *  a stranger's), with the chain's id: the edge's request id (`og-rid`) when the edge proof holds,
 *  else core's own. */
export function request_origin(request: Request): { root: Request; kind: ChainKind; id: string } {
	let root = request;
	let kind: ChainKind = 'self';
	for (let link = slot.links.get(root); link !== undefined; link = slot.links.get(root)) {
		if (link.kind === 'stranger') kind = 'stranger';
		else if (kind === 'self') kind = 'forward';
		root = link.parent;
	}
	let id = slot.ids.get(root);
	if (id === undefined) {
		const rid = facts_of(root).edgeProof
			? Headers.prototype.get.call(root.headers, 'og-rid')
			: null;
		id = rid ?? random.uuid();
		slot.ids.set(root, id);
	}
	return { root, kind, id };
}

/** The view ingest: an edge hit's synthetic request is the root of its own chain, whose id is the
 *  record's and whose browser id is the logged `og-vid`, never one minted for it. */
export function seed_chain(request: Request, id: string, vid: string | undefined): void {
	slot.ids.set(request, id);
	slot.vids.set(request, {
		value: vid !== undefined && VID_RE.test(vid) ? vid : undefined,
		minted: false
	});
}

/** Core only (hooks.ts): `event` is the Kit event of its request (the root of its own chain). */
export function note_event(event: RequestEvent): void {
	if (!slot.events.has(event.request)) slot.events.set(event.request, event);
}

/** The Kit event of `request`'s root. */
export function event_of(request: Request): RequestEvent | undefined {
	return slot.events.get(request_origin(request).root);
}

/** The root's own request is the page store's (a refresh or a warm request): it is no browser's. */
function warm(root: Request): boolean {
	return Headers.prototype.get.call(root.headers, 'x-ogygia-purpose') === 'warm';
}

// ── the visitor ──────────────────────────────────────────────────────────────────────────────────

const visitor_said = say({ max: 1 });

const NO_LOCALS = Object.freeze({}) as App.Locals;

/** The cookies of a root no Kit event was kept for (a test, a synthetic request): read from its
 *  header. */
function header_cookies_of(root: Request): RequestEvent['cookies'] {
	const all = () => request_cookies(root);
	return {
		get: (name: string) => all().get(name),
		getAll: () => [...all()].map(([name, value]) => ({ name, value })),
		set() {},
		delete() {},
		serialize: () => ''
	} as unknown as RequestEvent['cookies'];
}

/** The visitor of `request`'s chain, unobserved: a verified hop's claims under a federation
 *  forward; else the app's `visitor` called once at the chain's root; nobody for a stranger;
 *  undefined without a `visitor` option. A `visitor` that throws is
 *  said (`visitor_failed`) and reads as nobody. */
export function chain_visitor(request: Request): Visitor | undefined {
	const hop = hop_of(request);
	if (hop !== undefined) return hop;
	const fn = slot.current?.visitor;
	if (fn === undefined) return undefined;
	const { root, kind } = request_origin(request);
	if (kind === 'stranger') return undefined;
	const memo = slot.visitors.get(root);
	if (memo !== undefined) return memo.v;
	const event = slot.events.get(root);
	const input: VisitorEvent = {
		request: root,
		url: event?.url ?? new URL(root.url),
		cookies: event?.cookies ?? header_cookies_of(root),
		locals: event?.locals ?? NO_LOCALS
	};
	let v: Visitor | undefined;
	try {
		v = unobserved(() => fn(input)) ?? undefined;
		visitor_said.ok('visitor');
	} catch (error) {
		visitor_said.once('visitor', () => warn('visitor_failed', error));
		v = undefined;
	}
	slot.visitors.set(root, { v });
	return v;
}

/** `visitor(event)` from `ogygia/server`: the visitor, an observed read (vary `visitor:`, per
 *  visitor). Undefined, and nothing noted, without a `visitor` option. */
export function app_visitor(event: { request: Request }): Visitor | undefined {
	if (slot.current?.visitor === undefined && hop_of(event.request) === undefined) return undefined;
	note_vary(facts_of(event.request).reads, 'visitor:');
	return chain_visitor(event.request);
}

/** The chain's visitor claims to be a crawler or monitor: bucketed like anyone, never exposed. */
export function visitor_bot(request: Request): boolean {
	return chain_visitor(request)?.bot === true;
}

// ── the browser id ───────────────────────────────────────────────────────────────────────────────

/** An `og-vid` as a browser or an edge sends it: what an id minted here or at an edge looks like. */
const VID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** The app's `VidMint` rule holds for `root`: no consent cookie named, or it is present (with its
 *  value, when one is named). */
function consented(root: Request, mint: VidMint): boolean {
	const need = mint.requires;
	if (need === undefined) return true;
	const got = request_cookies(root).get(need.cookie);
	return got !== undefined && (need.value === undefined || got === need.value);
}

/** The browser id of `request`'s chain, read unobserved: the root's `og-vid`, or one minted on this
 *  first ask when the chain is the browser's own (not a forward, a stranger's or a warm one) and
 *  the `VidMint` rule holds; undefined otherwise. Minted after its answer left, it is said
 *  (`state_after_answer`): the id serves this request but is not sent. */
export function browser_id(request: Request): string | undefined {
	const model = slot.current;
	const hop = hop_of(request);
	if (hop !== undefined)
		return typeof hop.vid === 'string' && VID_RE.test(hop.vid) ? hop.vid : undefined;
	const { root, kind } = request_origin(request);
	const have = slot.vids.get(root);
	if (have !== undefined) return have.value;
	const sent = request_cookies(root).get(VID_COOKIE);
	if (sent !== undefined && VID_RE.test(sent)) {
		slot.vids.set(root, { value: sent, minted: false });
		return sent;
	}
	if (model === null || kind !== 'self' || warm(root) || !consented(root, model.vid)) {
		slot.vids.set(root, { value: undefined, minted: false });
		return undefined;
	}
	const value = random.uuid().replace(/-/g, '');
	slot.vids.set(root, { value, minted: true });
	if (slot.answers.get(root)?.$kind === 'answered')
		late_state(root, model.registry.owner('browser:')!, 'og-vid minted');
	return value;
}

/** Core's `browser:` owner: it keeps `og-vid`, and persists an id minted for the answer's chain. */
export function browser_owner(): VaryOwner {
	return {
		prefix: 'browser:',
		cookies: [VID_COOKIE],
		persist(request) {
			const vid = slot.vids.get(request);
			const model = slot.current;
			if (vid === undefined || !vid.minted || vid.value === undefined || model === null) return [];
			return [
				{
					name: VID_COOKIE,
					value: vid.value,
					maxAge: model.vid.days * 86_400,
					httpOnly: true,
					sameSite: 'lax',
					path: '/',
					why: 'mint'
				}
			];
		}
	};
}

/** The default mint rule: 400 days, no consent cookie. */
export const DEFAULT_VID: VidMint = Object.freeze({ days: VID_DAYS });

// ── reads, owners ────────────────────────────────────────────────────────────────────────────────

/** Notes a vary into the read set of `request` (and of the work running now). */
export function app_vary(request: Request, name: string, value?: string): void {
	note_vary(facts_of(request).reads, name, value);
}

/** The read set of `request` so far. */
export function app_reads(request: Request): Reads {
	return facts_of(request).reads;
}

/** The owner of `name` recomputes it for `request`, unobserved; with its carrier. */
export async function app_recompute(
	request: Request,
	name: string
): Promise<{ value?: string; carrier?: Carrier }> {
	const registry = current_registry();
	const owner = registry?.owner(name);
	if (owner?.recompute === undefined || registry === null || !registry.keyed(name)) return {};
	const value = await unobserved(() => owner.recompute!(request, name));
	return value === undefined ? {} : { value, carrier: registry.carrier(name) };
}

/** An owner learned that these varies' values may have changed: every vary store evicts the leaves
 *  tagged with them, and its `evicted` hook purges every edge copy by vary tag. */
export async function vary_changed(_owner: VaryOwner, names: readonly string[]): Promise<void> {
	if (names.length === 0) return;
	await app_stores().evict({ varies: names });
}

const late_said = say({ max: 1024 });

/** The route a request answers, for a message said once per route. */
function route_of(request: Request): string {
	const root = request_origin(request).root;
	return slot.events.get(root)?.route?.id ?? new URL(root.url).pathname;
}

/** An owner's state changed after `persist` ran for this answer: said once per route, in
 *  production too. */
export function late_state(request: Request, owner: VaryOwner, what: string): void {
	const route = route_of(request);
	late_said.once(`${owner.prefix} ${route}`, () =>
		warn('state_after_answer', { owner: owner.prefix, what, route })
	);
}

// ── views ────────────────────────────────────────────────────────────────────────────────────────

/** `app.views.ingest`: edge hits from the CDN's logs, walked in the page store and recomputed by the
 *  app's owners. One per process. */
export function view_ingest(): ViewIngest {
	return (slot.ingest ??= new ViewIngest({
		registry: () => slot.current?.registry ?? null,
		bot: visitor_bot,
		walk: async (resource, request) => {
			const store = app_stores().named(PAGE_STORE_NAME);
			return store === undefined ? null : store.walk(resource, request);
		},
		seed: seed_chain,
		resource: (url) => {
			const registry = slot.current?.registry;
			return resource_of(url, registry?.listedQuery(url).listed ?? []);
		}
	}));
}

// ── the answer ───────────────────────────────────────────────────────────────────────────────────

/** `facts.appCacheControl` of a remote answer: Kit stamps every one `private, no-store` outside
 *  prerendering, and a remote function cannot set headers, so the stamp is Kit's default, not the
 *  app's word. */
export const KIT_DEFAULT = 'kit_default';

const HTML_RE = /\.html$/;
const HTML_DATA_SUFFIX = '.html__data.json';
const after_public_said = say({ max: 1024 });

type Lines = readonly { owner: string; line: PersistLine }[];

/** Each request's persist lines, once they were asked for before its answer (a page store that
 *  must know them to keep the render): the answer then writes these same lines. */
const persisted_early = shared<{ lines: WeakMap<Request, Lines> }>({
	name: 'ogygia.persist-lines',
	version: 1,
	make: () => ({ lines: new WeakMap() })
});

/** `app.persisted`: the owners' persist lines for `request`, asked now instead of at the answer,
 *  and held for it; `facts.persisted` is set from them. Nothing for an app with no owners. */
export function persisted_now(request: Request): RequestFacts['persisted'] {
	const model = slot.current;
	if (model === null || !model.registry.opted) return facts_of(request).persisted;
	let lines = persisted_early.lines.get(request);
	if (lines === undefined) {
		lines = persist_lines(model.registry, request);
		persisted_early.lines.set(request, lines);
		note_persisted(request, lines);
	}
	return facts_of(request).persisted;
}

function note_persisted(request: Request, lines: Lines): void {
	if (lines.length > 0)
		facts_of(request).persisted = Object.freeze(
			lines.map(({ owner, line }) => ({ owner, name: line.name, why: line.why }))
		);
}

/** The owner of `name` gives the request inputs under which it recomputes `value` (a refresh or a
 *  warm render the page store makes), or undefined when they cannot be made. */
export function app_inputs(
	name: string,
	value: string
):
	| { cookies?: Readonly<Record<string, string>>; headers?: Readonly<Record<string, string>> }
	| undefined {
	const registry = current_registry();
	const owner = registry?.owner(name);
	if (owner?.inputs === undefined || registry === null || !registry.keyed(name)) return undefined;
	try {
		return owner.inputs(name, value);
	} catch (error) {
		warn('plugin_hook_failed', { name: `${owner.prefix} inputs` }, error);
		return undefined;
	}
}

/** A vary's `og-vary` member as the answer path writes it, and its source hash: what an edge that
 *  learns origin's walk (`og-chain`) is taught. Undefined when no owner keys it. */
/** The `changesAt` of `name`'s owner for `value`, or Infinity (none, or no owner keys it). */
export function app_changes_at(name: string, value: string): number {
	const registry = current_registry();
	const owner = registry?.owner(name);
	if (owner?.changesAt === undefined || registry === null || !registry.keyed(name)) return Infinity;
	try {
		return owner.changesAt(name, value) ?? Infinity;
	} catch (error) {
		warn('plugin_hook_failed', { name: `${owner.prefix} changesAt` }, error);
		// (a value whose end cannot be known is kept by no store)
		return 0;
	}
}

export function edge_member(name: string): { member: string; hash: string } | undefined {
	const model = slot.current;
	const registry = model?.registry;
	if (model == null || registry === undefined || !registry.keyed(name)) return undefined;
	const carrier = registry.carrier(name);
	return {
		member: vary_member(name, carrier, model.vid),
		hash: source_hash(name, carrier, model.vid)
	};
}

/** Each owner's `persist`, once: a hook that throws is said and adds no line. */
function persist_lines(
	registry: OwnerRegistry,
	request: Request
): { owner: string; line: PersistLine }[] {
	const out: { owner: string; line: PersistLine }[] = [];
	for (const owner of registry.owners) {
		if (owner.persist === undefined) continue;
		try {
			for (const line of owner.persist(request)) out.push({ owner: owner.prefix, line });
		} catch (error) {
			warn('plugin_hook_failed', { name: `${owner.prefix} persist` }, error);
		}
	}
	return out;
}

const owner_headers_said = say({ max: 1024 });

/** Each owner's `headers`, once, with the varies of its own the answer read. A field core writes
 *  is left out; a hook that throws, or gives a field no `Headers` takes, adds nothing. Each is said
 *  once per owner (and field). */
function owner_headers(
	registry: OwnerRegistry,
	request: Request,
	varies: ReadonlyMap<string, string | null>,
	grant: Grant | null
): Headers | null {
	let out: Headers | null = null;
	for (const owner of registry.owners) {
		if (owner.headers === undefined) continue;
		const mine = new Map<string, string | null>();
		for (const [name, value] of varies) if (registry.owner(name) === owner) mine.set(name, value);
		const failed = (error: unknown, what: string) =>
			owner_headers_said.once(`${owner.prefix} ${what}`, () =>
				warn('plugin_hook_failed', { name: `${owner.prefix} headers` }, error)
			);
		const own = new Headers();
		try {
			for (const [name, value] of Object.entries(owner.headers(request, mine) ?? {})) {
				if (core_writes(name.toLowerCase(), grant)) {
					failed(
						new Error(`\`${name}\` is written by core on the answer, never by an owner`),
						name
					);
					continue;
				}
				own.append(name, value);
			}
		} catch (error) {
			failed(error, '');
			continue;
		}
		own.forEach((value, name) => (out ??= new Headers()).append(name, value));
	}
	return out;
}

/** `response` with `added` appended; rebuilt only when its headers take no write. */
function with_headers(response: Response, added: Headers | null): Response {
	if (added === null) return response;
	const out = writable(response);
	added.forEach((value, name) => out.headers.append(name, value));
	return out;
}

/** The resource a request names with its listed query: its path, and its listed parameters,
 *  sorted and canonical. */
function resource_of(url: URL, listed: readonly (readonly [string, string])[]): string {
	return listed.length === 0
		? url.pathname
		: `${url.pathname}?${new URLSearchParams(listed as [string, string][]).toString()}`;
}

/** Whether a response's headers take a write; one that does not is rebuilt (its body moves). */
function writable(response: Response): Response {
	try {
		const probe = response.headers.get('x-ogygia-probe');
		response.headers.set('x-ogygia-probe', '');
		if (probe === null) response.headers.delete('x-ogygia-probe');
		else response.headers.set('x-ogygia-probe', probe);
		return response;
	} catch {
		return new Response(response.body, response);
	}
}

/**
 * The answer path, for every answer (Kit's, a plugin's request- or page-stage answer, a hole, a
 * remote call, a data request, a router answer), once per request, after the plugins' `response`
 * stage: the answer's status, each owner's `persist` lines and headers, then the verdict, then the
 * owners' headers. A later answer to the same request carries nothing. The response is rebuilt only
 * when its headers must change and cannot: an app with no varies, no persist lines, no owner
 * headers and no page store gets it back as it was.
 */
export function answer(event: RequestEvent, response: Response): Response {
	const model = slot.current;
	const request = event.request;
	let m = slot.answers.get(request);
	if (m === undefined) {
		m = $machine.$run(ANSWER);
		slot.answers.set(request, m);
	}
	if (!m.$move('open', 'answered')) return response;
	if (RULES) note_answer(request);
	const facts = facts_of(request);
	facts.status =
		body_unread(request, response) && request.method !== 'HEAD' ? 304 : response.status;
	if (model === null || !model.registry.opted) return response;
	const registry = model.registry;
	watch_view(event, registry, visitor_bot);
	const early = persisted_early.lines.get(request);
	const lines = early ?? persist_lines(registry, request);
	if (early === undefined) note_persisted(request, lines);
	const added = owner_headers(
		registry,
		request,
		facts.reads.varies,
		facts.grant === null || facts.grant === 'refused' ? null : facts.grant
	);

	// what it read
	const reads = facts.reads;
	const keyed: KeyedVary[] = [];
	const from: KeyedFrom[] = [];
	let per_visitor = false;
	for (const [name, value] of reads.varies) {
		if (value === null || !registry.keyed(name)) {
			per_visitor = true;
			continue;
		}
		const owner = registry.owner(name);
		const carrier = registry.carrier(name);
		keyed.push({ name, value, carrier, changesAt: owner?.changesAt?.(name, value) ?? Infinity });
		from.push(...keyed_from(carrier));
	}
	const url = event.url;
	const query = registry.listedQuery(url);
	const listed = query.listed.length > 0;
	if (listed) from.push({ kind: 'query' });
	const grant = facts.grant;
	if (lines.length === 0 && keyed.length === 0 && !listed && grant === null && !facts.edgeTarget)
		return with_headers(response, added);

	// (Kit's stamp on a remote answer is no word of the app's: the page store's grant decides, and
	// with no grant the answer keeps Kit's bytes)
	const recorded = facts.appCacheControl;
	let app: string | null;
	if (recorded === undefined || (recorded === KIT_DEFAULT && grant === null))
		app = response.headers.get('cache-control');
	else app = recorded === KIT_DEFAULT ? null : recorded;
	const proved = proved_by(facts.edge, facts.edgeProof, keyed, model.vid, {
		resource: resource_of(url, query.listed),
		listed,
		unlisted: query.unlisted.length > 0
	});
	let varies: VerdictAsk['varies'] = 'none';
	if (keyed.length > 0 || listed) varies = 'keyed';
	else if (per_visitor || reads.perVisitor !== null) varies = 'per_visitor';
	let granted: VerdictAsk['grant'] = 'grant';
	if (grant === null) granted = 'null';
	else if (grant === 'refused') granted = 'refused';
	const row = VERDICT.decide({
		personal: lines.length > 0 || facts.private,
		varies,
		grant: granted,
		proved,
		app: app_said(app)
	});
	if (row === 'unchanged' && lines.length === 0 && !facts.edgeTarget)
		return with_headers(response, added);
	if (RULES && row === 'private' && app !== null && /(^|,)\s*public\s*(,|$)/i.test(app))
		note_keyed_public_narrowed(`${url.pathname}: cache-control: ${app}`);

	let out = writable(response);
	for (const { line } of lines) {
		const path = line.path ?? '/';
		out.headers.append('set-cookie', cookie_line(line, model.secure));
		if (HTML_RE.test(path))
			out.headers.append(
				'set-cookie',
				cookie_line({ ...line, path: path.replace(HTML_RE, HTML_DATA_SUFFIX) }, model.secure)
			);
	}
	// (the earliest `changesAt` of the keyed varies, and of the stored copy's: its grant's `until`)
	const until =
		keyed.length > 0 || listed
			? Math.min(
					grant !== null && grant !== 'refused' ? (grant.until ?? Infinity) : Infinity,
					...keyed.map((k) => k.changesAt)
				)
			: Infinity;
	const cap = seconds_until(until, clock.wall());
	write_verdict(out.headers, {
		row,
		keyed: from,
		grant: grant === null || grant === 'refused' ? null : grant,
		app,
		cap
	});
	if (facts.edgeTarget) {
		const members: string[] = [];
		for (const [name, value] of reads.varies)
			members.push(
				vary_member(name, value === null ? undefined : registry.carrier(name), model.vid)
			);
		if (members.length > 0) out.headers.set('og-vary', members.join(', '));
		const bypass = registry.bypass();
		if (bypass.length > 0)
			out.headers.set(
				'og-bypass',
				bypass.map((c) => `"${c.replace(/["\\]/g, '\\$&')}"`).join(', ')
			);
	}
	added?.forEach((value, name) => out.headers.append(name, value));
	const cc = out.headers.get('cache-control');
	if (cc !== null && /(^|,)\s*(public|s-maxage)/i.test(cc)) watch_after_public(request, cc, keyed);
	return out;
}

/** An answer left with public headers: a keyed vary read after it is said, once per route, naming
 *  the vary and the `cache-control` that left. */
function watch_after_public(request: Request, cc: string, keyed: readonly KeyedVary[]): void {
	const had = new Set(keyed.map((k) => k.name));
	const owner: Scope = request_scope(request);
	owner.defer(() => {
		const registry = current_registry();
		for (const [name, value] of facts_of(request).reads.varies) {
			if (had.has(name) || value === null || registry?.keyed(name) !== true) continue;
			const route = route_of(request);
			after_public_said.once(`${route} ${name}`, () =>
				warn('keyed_after_public_headers', { vary: name, cacheControl: cc, route })
			);
		}
	});
}

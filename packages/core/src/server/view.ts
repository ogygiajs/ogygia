/**
 * VIEWS: which answers a visitor saw, told to the vary owners that keep exposures (flags spec §2.6,
 * §15).
 *
 * - `VIEW` decides from the request's kind, the visitor's `bot` claim, its purpose, its method, the
 *   answer's status and how its body ended. A request is a view iff it is a document, a router
 *   answer, a hole or a fragment, a GET, 2xx or 304, not a history restore or the page store's own
 *   `warm`, not cancelled, and not a crawler's. A prefetch is a view flagged `prefetch`.
 * - At the request scope's end (after the body's last chunk), core calls each owner's `viewed` with
 *   that owner's varies the request read: a read after the shell, in a late region or a later part
 *   of a streamed page, is counted. A view counts a name only after its read, and every read
 *   before the request's scope ends: a late region's read is counted. For a hole, the varies its
 *   capability's `seen` names were counted by its document and are left out.
 * - Edge hits come from the CDN's logs, through the page store's receiver, into `ingest`: an
 *   in-process call, never a request. No request reaches the ingest: edge hits come only from the
 *   CDN's logs. Each record is recomputed, never trusted. An edge hit whose log record is
 *   delivered is exposed once, with only the varies origin recomputed equal. A record the CDN
 *   dropped is counted and said with `view_record_lost`, never a silent zero. A crawler or monitor
 *   is bucketed like anyone, and its views are never exposures. A request is exposed once, whether
 *   the edge or origin served it. A CDN subrequest is never a view.
 *
 * Nothing here runs unless an owner in `vary.owners` has `viewed`: an app without one gets every
 * answer as before.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { cache, clock, decisions, say, slot as shared, type Decisions } from '@ogygia/machine';
import { warn } from '../messages/server.ts';
import { facts_of } from '../plugin/facts.ts';
import type { OwnerRegistry } from '../plugin/owners.ts';
import { request_scope } from '../plugin/request-scope.ts';
import type { EdgeHit, VaryOwner, View } from '../plugin/vary.ts';
import { is_islands_endpoint } from './endpoint.ts';
import { PAGE_FACTS_HEADER } from './page-facts.ts';
import { unobserved } from './read-trace.ts';

/** Core's request kinds, as `VIEW` reads them. */
export type RequestKind =
	| 'document'
	| 'data'
	| 'answer'
	| 'hole'
	| 'remote'
	| 'lookup'
	| 'sub'
	| 'fragment';

export type ViewAsk = {
	kind: RequestKind;
	bot: boolean;
	purpose: 'nav' | 'prefetch' | 'history' | 'warm';
	method: 'get' | 'head' | 'write';
	status: '2xx' | '304' | '3xx' | '4xx' | '5xx';
	ended: 'body' | 'cancelled' | 'unread';
};

/** Whether a request is a view, and whether a prefetch made it. */
export type ViewRow = 'none' | 'view' | 'prefetch';

const VIEWED_KINDS: ReadonlySet<RequestKind> = new Set(['document', 'answer', 'hole', 'fragment']);

/** THE VIEW TABLE: every row listed, snapshotted and tested (test/view.test.ts). */
export const VIEW: Decisions<ViewAsk, ViewRow> = decisions({
	name: 'view',
	inputs: {
		kind: ['document', 'data', 'answer', 'hole', 'remote', 'lookup', 'sub', 'fragment'],
		bot: [false, true],
		purpose: ['nav', 'prefetch', 'history', 'warm'],
		method: ['get', 'head', 'write'],
		status: ['2xx', '304', '3xx', '4xx', '5xx'],
		ended: ['body', 'cancelled', 'unread']
	} as const,
	decide: (i): ViewRow => {
		if (!VIEWED_KINDS.has(i.kind) || i.method !== 'get') return 'none';
		if (i.status !== '2xx' && i.status !== '304') return 'none';
		if (i.purpose === 'history' || i.purpose === 'warm') return 'none';
		if (i.ended === 'cancelled' || i.bot) return 'none';
		return i.purpose === 'prefetch' ? 'prefetch' : 'view';
	}
});

/** The router's own answer fetches carry it (runtime/router-nav.ts `nav_headers`). */
const SPA_HEADER = 'x-ogygia-spa';
/** The browser runtime's view id (runtime/view-id.ts), on the fetches it made when views are on. */
export const VIEW_HEADER = 'x-ogygia-view';
/** What a view id the runtime minted looks like; anything else is no id. */
const VIEW_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const header = (request: Request, name: string): string | null =>
	Headers.prototype.get.call(request.headers, name);

/** The requests a federation peer answers with a fragment, each with the path of the page it
 *  renders. One global slot: the federation package and core may load two copies of this module. */
const fragments = shared<{ paths: WeakMap<Request, string> }>({
	name: 'ogygia.view-fragments',
	version: 1,
	make: () => ({ paths: new WeakMap() })
});

/** A federation peer answers `request` with a fragment of its page at `path`: its kind is
 *  `fragment`, and a view of it names that path. */
export function note_fragment(request: Request, path: string): void {
	fragments.paths.set(request, path);
}

/** The kind of `event`'s request: a peer's fragment answer is a fragment, the islands endpoint's
 *  are holes, Kit's remote calls, data and sub-requests are theirs, a page-facts lookup is a
 *  lookup, the router's fetch is an answer, and every other request a document. */
export function request_kind(
	event: Pick<RequestEvent, 'url' | 'request'> & Partial<RequestEvent>
): RequestKind {
	if (fragments.paths.has(event.request)) return 'fragment';
	if (is_islands_endpoint(event.url.pathname)) return 'hole';
	if (event.isRemoteRequest === true) return 'remote';
	if (event.isDataRequest === true)
		return header(event.request, PAGE_FACTS_HEADER) !== null ? 'lookup' : 'data';
	if (event.isSubRequest === true) return 'sub';
	if (header(event.request, SPA_HEADER) !== null) return 'answer';
	return 'document';
}

/** The request's purpose: `x-ogygia-purpose` (the router's and the page store's), else
 *  `Sec-Purpose: prefetch` (or `prefetch;prerender`, the browser's own speculation), else `nav`. */
export function purpose_of(purpose: string | null, sec_purpose: string | null): ViewAsk['purpose'] {
	if (purpose === 'prefetch' || purpose === 'history' || purpose === 'warm') return purpose;
	if (sec_purpose !== null && /(^|[\s;,])prefetch($|[\s;,])/.test(sec_purpose)) return 'prefetch';
	return 'nav';
}

export function status_class(status: number): ViewAsk['status'] {
	if (status === 304) return '304';
	if (status >= 200 && status < 300) return '2xx';
	if (status < 400) return '3xx';
	return status < 500 ? '4xx' : '5xx';
}

function method_of(method: string): ViewAsk['method'] {
	const m = method.toUpperCase();
	if (m === 'GET') return 'get';
	return m === 'HEAD' ? 'head' : 'write';
}

// ── what a request saw ───────────────────────────────────────────────────────────────────────────

/** Per request: the varies its holes' capabilities say the document counted, and whether the page
 *  store answered it from a leaf. */
const seen = new WeakMap<Request, Set<string>>();
const from_store = new WeakSet<Request>();

/** The islands endpoint: a hole's capability names these varies as its document's (`seen`); a
 *  batch's holes add theirs together. */
export function note_seen(request: Request, names: readonly string[]): void {
	if (names.length === 0) return;
	let set = seen.get(request);
	if (set === undefined) seen.set(request, (set = new Set()));
	for (const name of names) set.add(name);
}

/** The app's stores: the page store answered `request` from a leaf. */
export function note_served_from_store(request: Request): void {
	from_store.add(request);
}

/** The most bytes `seen` takes in a capability: past it, names are cut and the hole counts them
 *  again (an exposure counted twice, never one lost). Bounds the capability URL. */
export const SEEN_MAX_BYTES = 512;
/** Between two names of `seen` in a capability: a vary name never holds a newline. */
const SEEN_SEP = '\n';

/** The capability's `seen`: the names of the varies the page had read by the mint, in read order,
 *  cut to `SEEN_MAX_BYTES`; '' when the page has read no keyed vary, so the capability is as it
 *  was. */
export function seen_field(
	registry: OwnerRegistry | null,
	reads: ReadonlyMap<string, string | null>
): string {
	if (registry === null) return '';
	let keyed = false;
	const names: string[] = [];
	let bytes = 0;
	for (const [name, value] of reads) {
		if (value !== null && registry.keyed(name)) keyed = true;
		if (registry.owner(name) === undefined) continue;
		const add = new TextEncoder().encode(name).length + (names.length > 0 ? 1 : 0);
		if (bytes + add > SEEN_MAX_BYTES) break;
		bytes += add;
		names.push(name);
	}
	return keyed ? names.join(SEEN_SEP) : '';
}

/** The names a capability's `seen` field carries. */
export function seen_names(field: string): string[] {
	return field === '' ? [] : field.split(SEEN_SEP);
}

// ── the view at the request's end ────────────────────────────────────────────────────────────────

const viewed_said = say();

/** Each owner's own varies of `varies`, less the names in `skip`, handed to its `viewed`. */
function tell(
	registry: OwnerRegistry,
	viewers: readonly VaryOwner[],
	view: View,
	varies: Iterable<readonly [string, string | null]>,
	skip: ReadonlySet<string> | undefined
): number {
	const by_owner = new Map<VaryOwner, Map<string, string | null>>();
	for (const [name, value] of varies) {
		if (skip?.has(name) === true) continue;
		const owner = registry.owner(name);
		if (owner?.viewed === undefined) continue;
		let mine = by_owner.get(owner);
		if (mine === undefined) by_owner.set(owner, (mine = new Map()));
		mine.set(name, value);
	}
	let told = 0;
	for (const owner of viewers) {
		const mine = by_owner.get(owner);
		if (mine === undefined) continue;
		try {
			owner.viewed!(view, mine);
			told += mine.size;
			viewed_said.ok(owner.prefix);
		} catch (error) {
			viewed_said.once(owner.prefix, () =>
				warn('plugin_hook_failed', { name: `${owner.prefix} viewed` }, error)
			);
		}
	}
	return told;
}

/**
 * The answer path (request-model.ts `answer`), once per answer: when an owner keeps views and the
 * request's kind can be one, its view is decided and told at the request scope's end, from every
 * vary the request read by then.
 */
export function watch_view(
	event: Pick<RequestEvent, 'url' | 'request'> & Partial<RequestEvent>,
	registry: OwnerRegistry,
	visitor_bot: (request: Request) => boolean
): void {
	const viewers = registry.owners.filter((owner) => owner.viewed !== undefined);
	if (viewers.length === 0) return;
	const kind = request_kind(event);
	if (!VIEWED_KINDS.has(kind)) return;
	const request = event.request;
	const path = fragments.paths.get(request) ?? event.url.pathname;
	const at = clock.wall();
	request_scope(request).defer(() => {
		const facts = facts_of(request);
		const row = VIEW.decide({
			kind,
			bot: visitor_bot(request),
			purpose: purpose_of(header(request, 'x-ogygia-purpose'), header(request, 'sec-purpose')),
			method: method_of(request.method),
			status: status_class(facts.status ?? 0),
			ended: facts.ended ?? 'cancelled'
		});
		if (row === 'none') return;
		const id = header(request, VIEW_HEADER);
		const view: View = {
			kind: kind as View['kind'],
			prefetch: row === 'prefetch',
			status: facts.status ?? 0,
			path,
			served: from_store.has(request) ? 'store' : 'render',
			...(id !== null && VIEW_ID_RE.test(id) ? { id } : {}),
			at,
			request
		};
		tell(
			registry,
			viewers,
			view,
			facts.reads.varies,
			kind === 'hole' ? seen.get(request) : undefined
		);
	});
}

// ── edge hits, from the CDN's logs ───────────────────────────────────────────────────────────────

/** How long an edge hit's id is remembered, so a record delivered again is not exposed again: the
 *  CDN's log delivery retries within minutes, and an hour covers a consumer that re-reads a batch it
 *  failed to delete. Across processes the exposure id dedupes (flags' `exposureId`). */
export const VIEW_ID_WINDOW_MS = 3_600_000;
/** The most edge hit ids one process remembers at once (the least recently seen go first): a
 *  busy page's hour of hits, bounded so a flood of records cannot grow the server. */
export const VIEW_IDS_MAX = 100_000;
/** The page store's vary store (`app.stores.open({ name: 'postrender' })`): the walk an edge hit
 *  with no logged `og-key` is read by. */
export const PAGE_STORE_NAME = 'postrender';
/** The origin a synthetic request of an edge hit names when the record names no host. */
const INGEST_ORIGIN = 'http://edge-hit.invalid';

/** What the ingest needs of the app: its owners, the visitor's `bot` claim for a request, the
 *  page store's walk, how a request's chain is seeded, and how a vary is recomputed. */
export interface IngestDeps {
	readonly registry: () => OwnerRegistry | null;
	readonly bot: (request: Request) => boolean;
	readonly walk: (
		resource: { kind: 'page' | 'hole'; id: string; host: string },
		request: Request
	) => Promise<{ readonly names: readonly string[]; get(name: string): string | undefined } | null>;
	/** The synthetic request is the root of a chain whose id is the record's and whose browser id
	 *  is the logged `og-vid` (never minted). */
	readonly seed: (request: Request, id: string, vid: string | undefined) => void;
	readonly resource: (url: URL) => string;
}

/** An `og-key`'s varies, with the values the edge keyed on; null when it is not a key this grammar
 *  makes (`<kind>.<resource>&<name>;x<hash>=<value>…`, the page store's), or a hashed one, which
 *  names none. */
export function key_varies(key: string): Map<string, string> | null {
	if (key.length < 3 || (key[0] !== 'n' && key[0] !== 'l') || key[1] !== '.' || key[2] === '~')
		return null;
	const out = new Map<string, string>();
	const parts = key.slice(2).split('&');
	try {
		for (const part of parts.slice(1)) {
			const semi = part.indexOf(';x');
			const eq = part.indexOf('=', semi);
			if (semi <= 0 || eq < 0) return null;
			out.set(decodeURIComponent(part.slice(0, semi)), decodeURIComponent(part.slice(eq + 1)));
		}
		// oxlint-disable-next-line ogygia/no-silent-failures -- a malformed escape is no key this grammar made: the caller walks the record instead, and says it when the walk cannot name it
	} catch {
		return null;
	}
	return out;
}

const same_names = (a: readonly string[], b: readonly string[]): boolean =>
	a.length === b.length && a.every((n, i) => n === b[i]);

/** The view ingest: `app.views.ingest`. */
export class ViewIngest {
	readonly #deps: IngestDeps;
	readonly #ids = cache<string, true>({
		name: 'edge hit ids',
		max: VIEW_IDS_MAX,
		keep: VIEW_ID_WINDOW_MS
	});
	readonly #said = say();

	constructor(deps: IngestDeps) {
		this.#deps = deps;
	}

	/** A streak of one kind of record said once, until a record without it passes. */
	#streak(
		code: 'view_record_lost' | 'view_record_truncated' | 'view_key_mismatch' | 'view_unwalkable',
		on: boolean,
		args: Record<string, unknown>
	): void {
		if (!on) return this.#said.ok(code);
		this.#said.once(code, () => warn(code, args as never));
	}

	/** Edge hits from a CDN log. Each record is recomputed, never trusted; returns how many
	 *  exposures it produced (vary values handed to owners). `lost`: records the receiver knows its
	 *  CDN dropped. */
	async ingest(records: readonly EdgeHit[], o: { lost?: number } = {}): Promise<number> {
		const lost = o.lost ?? 0;
		this.#streak('view_record_lost', lost > 0, { lost });
		const registry = this.#deps.registry();
		const viewers = registry?.owners.filter((owner) => owner.viewed !== undefined) ?? [];
		let told = 0;
		for (const hit of records) {
			if (hit.cache === 'origin') continue;
			if (this.#ids.has(hit.id)) continue;
			this.#ids.set(hit.id, true);
			this.#streak('view_record_truncated', hit.truncated === true, { path: hit.path });
			if (hit.truncated === true) continue;
			if (registry === null || viewers.length === 0) continue;
			told += await this.#one(hit, registry, viewers);
		}
		return told;
	}

	async #one(
		hit: EdgeHit,
		registry: OwnerRegistry,
		viewers: readonly VaryOwner[]
	): Promise<number> {
		const url = new URL(hit.path, hit.host ? `https://${hit.host}` : INGEST_ORIGIN);
		const cookies = Object.entries(hit.cookies)
			.filter((e): e is [string, string] => typeof e[1] === 'string')
			.map(([k, v]) => `${k}=${v}`)
			.join('; ');
		const request = new Request(url, {
			headers: { 'user-agent': hit.userAgent, ...(cookies ? { cookie: cookies } : {}) }
		});
		this.#deps.seed(request, hit.id, hit.cookies['og-vid']);
		const kind = hit.kind === 'page' ? 'document' : 'hole';
		const row = VIEW.decide({
			kind,
			bot: this.#deps.bot(request),
			purpose: purpose_of(hit.purpose, hit.secPurpose),
			method: 'get',
			status: status_class(hit.status),
			ended: 'body'
		});
		if (row === 'none') return 0;
		const keyed = hit.ogKey ? key_varies(hit.ogKey) : null;
		const walk = await this.#deps.walk(
			{ kind: hit.kind, id: this.#deps.resource(url), host: hit.host ?? '' },
			request
		);
		const names = keyed !== null ? [...keyed.keys()] : walk?.names;
		this.#streak('view_unwalkable', names === undefined, { path: hit.path });
		if (names === undefined) return 0;
		const gone = names.filter((name) => registry.owner(name) === undefined);
		const mismatch = keyed !== null && walk !== null && !same_names(names, walk.names);
		this.#streak('view_key_mismatch', mismatch || gone.length > 0, {
			path: hit.path,
			gone: gone.join(', ')
		});
		const kept = new Map<string, string | null>();
		for (const name of names) {
			const owner = registry.owner(name);
			if (owner?.recompute === undefined || !registry.keyed(name)) continue;
			const logged = keyed !== null ? keyed.get(name) : walk?.get(name);
			if (logged === undefined) continue;
			let value: string | undefined;
			try {
				value = await unobserved(() => owner.recompute!(request, name));
			} catch (error) {
				this.#said.once(`${owner.prefix} recompute`, () =>
					warn('plugin_hook_failed', { name: `${owner.prefix} recompute` }, error)
				);
				continue;
			}
			if (value === logged) kept.set(name, value);
		}
		const view: View = {
			kind,
			prefetch: row === 'prefetch',
			status: hit.status,
			path: url.pathname,
			served: 'edge',
			id: hit.id,
			at: hit.at,
			request
		};
		return tell(registry, viewers, view, kept, undefined);
	}
}

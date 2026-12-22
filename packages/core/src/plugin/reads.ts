import type { RequestEvent } from '@sveltejs/kit';
import { slot as shared } from '@ogygia/machine';
import { merge_seed_ask, type SeedAsk, type SeedKeys } from '../server/seed-shape.ts';

/**
 * One render's read set: what it read that is not the same for every visitor, or for every page. A
 * cache keeps a render only for the callers it is the same for (server/render-cache.ts, a plugin's
 * page store). Every way ogygia learns of such a read notes it in one:
 *
 * - a flag decided for the visitor (`@ogygia/flags`), a streamed load, a plugin's `ctx.perVisitor`;
 * - a cookie, personal header, `locals` value, client address, platform value or credentialed
 *   `fetch` the render saw ({@link observe_reads});
 * - the `page.data` or `page.url` a hole's tree read (server/render-page.ts). The page is the
 *   render's identity, not the visitor's: ogygia's own look-up of it is no read at all. Looked-up
 *   page data was made with the visitor's inputs, so a read of it names those facts
 *   ({@link Reads.pageFacts}): a render is kept only under a key that names the same facts.
 * - the `page.data` keys its islands' clients read ({@link Reads.pageKeys}): what its answer
 *   carries of the looked-up page, so it carries none of another render's.
 *
 * A request's facts hold its read set (`facts.reads`). Work that may be kept (a cached hole render)
 * runs in its own set under it, its `parent` (server/read-trace.ts): a read lands in the innermost
 * set and in every set around it, so a hole rendered into a page makes that page per-visitor too.
 * A plain shape, not a class: core's own types and its built types (and a plugin's copy of this
 * module) must agree on it. {@link ReadSet} is the one that keeps the state.
 */
export interface Reads {
	/** Every vary read, in first-read order: its value when it is keyed, or null when it is per
	 *  visitor. A vary is keyed when it was noted with a value and its owner can recompute it; any
	 *  other vary is per-visitor. */
	readonly varies: ReadonlyMap<string, string | null>;
	/** The first per-visitor vary read (`flag:<name>`, `cookie:<name>`, `header:<name>`,
	 *  `locals.<key>`, a plugin's reason, `<vary> twice`), or null. */
	readonly perVisitor: string | null;
	/** The render read its page (`page.data`, or the url of the page it renders for): its output
	 *  is one page's. */
	readonly pageData: boolean;
	/** The looked-up page facts the render read ({@link UNNAMED_READ}: facts that cannot be named, a
	 *  failed lookup's empty page among them), or null when it read none. */
	readonly pageFacts: FactsRead | null;
	/** The `page.data` keys the render's islands asked for (`'all'`, or the key set), or null when
	 *  none asked. */
	readonly pageKeys: SeedKeys | null;
	/** A vary the render depended on (`ReadSet.vary`). With a value it is keyed iff its owner can
	 *  recompute it; with none, or a second, different value for one vary in one set, it is
	 *  per-visitor (the first per-visitor vary names the set, a second value as `<vary> twice`). */
	vary(name: string, value?: string): void;
	/** The render's page was read; `facts`: the looked-up facts it read them from. */
	page(facts?: FactsRead): void;
	/** An island in the render asked for these `page.data` keys. */
	ask(keys: SeedAsk): void;
}

/** The tag of page facts that cannot be named: a failed lookup's empty page, facts that stream, or
 *  two different facts read in one set. No cache key names them, so a render that read them is
 *  never kept. */
export const UNNAMED_FACTS = '';

/** Looked-up page facts as a read set holds them: by reference, one per lookup answer. Only a
 *  cache that would keep a render asks for their {@link FactsRead.tag}, so a render no cache keeps
 *  never names them. */
export interface FactsRead {
	/** The facts' tag ({@link UNNAMED_FACTS}: they cannot be named), worked out on first ask. */
	readonly tag: string;
}

/** The read of facts that cannot be named (a failed lookup, or two different facts in one set). */
export const UNNAMED_READ: FactsRead = Object.freeze({ tag: UNNAMED_FACTS });

/** A read set ({@link Reads}) that keeps its own reads and passes each up to `parent`. */
export class ReadSet implements Reads {
	readonly #parent: Reads | null;
	#per_visitor: string | null = null;
	#varies: Map<string, string | null> | null = null;
	#page_data = false;
	#page_facts: FactsRead | null = null;
	#page_keys: SeedKeys | null = null;

	/** A new read set inside `parent` (its reads pass up to it). */
	constructor(parent: Reads | null = null) {
		this.#parent = parent;
	}

	get perVisitor(): string | null {
		return this.#per_visitor;
	}

	get varies(): ReadonlyMap<string, string | null> {
		return this.#varies ?? NO_VARIES;
	}

	get pageData(): boolean {
		return this.#page_data;
	}

	get pageFacts(): FactsRead | null {
		return this.#page_facts;
	}

	get pageKeys(): SeedKeys | null {
		return this.#page_keys;
	}

	vary(name: string, value?: string): void {
		const varies = (this.#varies ??= new Map());
		const was = varies.get(name);
		const keyed = value !== undefined && (slot.keyed?.(name) ?? false);
		if (was === undefined && !varies.has(name)) {
			varies.set(name, keyed ? value : null);
			if (!keyed && this.#per_visitor === null) this.#per_visitor = name;
		} else if (was !== null && was !== undefined && (!keyed || was !== value)) {
			// a second, different value for one vary: neither value names the render
			varies.set(name, null);
			if (this.#per_visitor === null) this.#per_visitor = `${name} twice`;
		}
		this.#parent?.vary(name, value);
	}

	page(facts?: FactsRead): void {
		this.#page_data = true;
		if (facts !== undefined)
			this.#page_facts =
				this.#page_facts === null || this.#page_facts === facts ? facts : UNNAMED_READ;
		this.#parent?.page(facts);
	}

	ask(keys: SeedAsk): void {
		this.#page_keys = merge_seed_ask(this.#page_keys, keys);
		this.#parent?.ask(keys);
	}
}

const NO_VARIES: ReadonlyMap<string, string | null> = new Map();

interface ReadsSlot {
	open: (() => Reads | undefined) | null;
	/** True while the running work is unobserved (`app.unobserved`): nothing it reads is noted. */
	quiet: (() => boolean) | null;
	/** Whether the owner of a vary can recompute it (the app's owner registry); none: no vary is
	 *  keyed. */
	keyed: ((name: string) => boolean) | null;
	/** How a request's own reads are noted past the default rule: a cookie or header the app's
	 *  `vary` lists (noted with its value), or one it lists as inert. */
	listed: Listed | null;
}
/** What the app's `vary` option lists, as {@link observe_reads} asks it. */
export interface Listed {
	/** `vary.cookies` lists `name`: a read of it is noted with its value (`''` when absent). */
	cookie(name: string): boolean;
	/** `vary.headers` lists `name` (lower-case): the same. */
	header(name: string): boolean;
	/** `vary.inert` lists `name`: an app read of it is said (`inert_cookie_read`). */
	inert(name: string): boolean;
	/** Says an app read of the inert cookie `name`. */
	inert_read(name: string): void;
}
const slot = shared<ReadsSlot>({
	name: 'ogygia.reads',
	version: 2,
	make: () => ({ open: null, quiet: null, keyed: null, listed: null })
});

/** Core only: how keyed varies are told from per-visitor ones (the app's owner registry). */
export function set_vary_keyed(fn: ((name: string) => boolean) | null): void {
	slot.keyed = fn;
}

/** Core only: what the app's `vary` option lists, for {@link observe_reads}. */
export function set_listed_reads(listed: Listed | null): void {
	slot.listed = listed;
}

/** Core only (server/read-trace.ts): how unobserved work is told. */
export function set_quiet_reads(fn: (() => boolean) | null): void {
	slot.quiet = fn;
}

/** Core only (server/read-trace.ts): how the read set of the running work is found. One slot for
 *  the process, so a plugin package and core that load two copies of this module share it. */
export function set_open_reads(fn: (() => Reads | undefined) | null): void {
	slot.open = fn;
}

/** The read set of the work running now (a cached render's own), or undefined outside one. */
export function open_reads(): Reads | undefined {
	return slot.open?.();
}

/** A vary read by `request`'s code: into the running work's set and the request's. Unobserved
 *  work notes nothing. */
export function note_vary(request_reads: Reads, name: string, value?: string): void {
	if (slot.quiet?.()) return;
	const open = open_reads();
	open?.vary(name, value);
	request_reads.vary(name, value);
}

const PERSONAL_HEADERS: ReadonlySet<string> = new Set([
	'cookie',
	'authorization',
	'proxy-authorization',
	'accept-language',
	'user-agent',
	'referer',
	'forwarded',
	'x-forwarded-for',
	'x-forwarded-host',
	'x-real-ip',
	'x-client-ip',
	'x-api-key',
	'x-user',
	'x-user-id',
	'x-session',
	'x-session-id'
]);
const PERSONAL_HEADER_RE =
	/client-ip|connecting-ip|(?:^|-)ip(?:-|$)|country|city|geo|latitude|longitude|postal|timezone|session|auth|token|user|email|principal|identity|oidc|jwt|assertion|cert|ssl-client|(?:^|-)(?:s-)?dn(?:-|$)/;

/** A header that names, places or describes one visitor. */
export function is_personal_header(name: string): boolean {
	const n = name.toLowerCase();
	return PERSONAL_HEADERS.has(n) || (!n.startsWith('sec-') && PERSONAL_HEADER_RE.test(n));
}

const SHARED_PLATFORM: ReadonlySet<string> = new Set(['env', 'caches']);
const SHARED_PLATFORM_CONTEXT: ReadonlySet<string> = new Set([
	'waitUntil',
	'passThroughOnException'
]);

function is_default_value(value: unknown): boolean {
	if (value === undefined || value === null || value === '' || value === false) return true;
	if (Array.isArray(value)) return value.length === 0;
	if (typeof value === 'object') {
		const proto = Object.getPrototypeOf(value);
		if (proto === Object.prototype || proto === null) {
			return Object.keys(value as Record<string, unknown>).length === 0;
		}
	}
	return false;
}

const observed = new WeakSet<Request>();

const addresses = new WeakMap<RequestEvent, () => string>();

/** The personal headers `headers` carries, by the same test {@link observe_reads} uses, read past
 *  its watch (ogygia's own read: a key that names the visitor, never the render's). As the headers
 *  iterate: lower-case names, in order. */
export function unwatched_personal_headers(headers: Headers): [name: string, value: string][] {
	const out: [string, string][] = [];
	for (const [name, value] of Headers.prototype.entries.call(headers))
		if (is_personal_header(name)) out.push([name, value]);
	return out;
}

/** The client's address as Kit gives it, read past {@link observe_reads}' watch: ogygia's own read
 *  (a key that names the visitor), never the render's. Null when Kit cannot say. */
export function unwatched_address(event: RequestEvent): string | null {
	try {
		const original = addresses.get(event);
		return original ? original() : event.getClientAddress();
		// oxlint-disable-next-line ogygia/no-silent-failures -- no address: the caller names no visitor
	} catch {
		return null;
	}
}

/**
 * Note the event's personal reads from now on: a cookie, a personal header (by name, by `has`, or
 * the headers read whole while one is there, a clone's too), a `locals` value that is not its
 * default (a function there included), the client address, per-request `platform` data, and a
 * `fetch` Kit sends the visitor's credentials with. A default (`undefined`, `null`, `''`, `false`,
 * an empty plain object or array) is the same for everyone: what a visitor without the cookie or
 * user sees. A personal header is one of a fixed list (`cookie`, `authorization`,
 * `accept-language`, `user-agent`, `referer`, the forwarding and `x-user` / `x-session` ones) or one a
 * host or proxy adds per visitor (the client's address, where it is, who it is); the rest (`host`,
 * `sec-fetch-*`, `accept-encoding`, …) is delivery plumbing. Of `platform`, only the app's bindings
 * (`env`, `caches`) and the hand-off for work past the response are the same for every request.
 * Patches `event.cookies.get`/`getAll`, the
 * request's headers and `clone`, and `event.locals`/`fetch`/`getClientAddress`/`platform` in place
 * (Kit and its WeakMap-keyed internals keep the same objects), once per request. A read lands in the
 * read set of the work running then, and in the request's. Every kind is a case in
 * packages/postrender/test/postrender.test.ts › "every way a render reaches the visitor …".
 *
 * Blind spots: reads made before this runs (an upstream handle that primes `locals`: the render's
 * read of `locals` is seen instead), and the clock or randomness.
 */
export function observe_reads(event: RequestEvent, request_reads: Reads): void {
	if (observed.has(event.request)) return;
	observed.add(event.request);
	const note = (input: string) => note_vary(request_reads, input);
	const listed = slot.listed;

	const cookies = event.cookies;
	const get = cookies.get.bind(cookies);
	const get_all = cookies.getAll.bind(cookies);
	cookies.get = ((name: string, opts?: never) => {
		const value = get(name, opts);
		// a cookie the app lists is a vary keyed by its value: an absent one is read too
		if (listed?.cookie(name)) note_vary(request_reads, `cookie:${name}`, value ?? '');
		else if (!is_default_value(value)) {
			if (listed?.inert(name) && !slot.quiet?.()) listed.inert_read(name);
			note(`cookie:${name}`);
		}
		return value;
	}) as typeof cookies.get;
	cookies.getAll = ((opts?: never) => {
		const all = get_all(opts);
		if (all.length > 0) note('cookies.getAll');
		return all;
	}) as typeof cookies.getAll;

	watch_request(
		event.request,
		note,
		listed
			? (name, value) => {
					if (!listed.header(name)) return false;
					note_vary(request_reads, `header:${name}`, value ?? '');
					return true;
				}
			: null
	);

	(event as { locals: App.Locals }).locals = new Proxy(event.locals, {
		get(target, prop, receiver) {
			const value = Reflect.get(target, prop, receiver);
			// (a function there is a getter of the visitor's data: a session's `auth()`)
			if (typeof prop === 'string' && !is_default_value(value)) note(`locals.${prop}`);
			return value;
		},
		has(target, prop) {
			const there = Reflect.has(target, prop);
			if (there && typeof prop === 'string' && !is_default_value(Reflect.get(target, prop)))
				note(`locals.${prop}`);
			return there;
		},
		ownKeys(target) {
			const keys = Reflect.ownKeys(target);
			for (const k of keys)
				if (typeof k === 'string' && !is_default_value(Reflect.get(target, k))) {
					note(`locals.${k}`);
					break;
				}
			return keys;
		}
	});

	const fetch = event.fetch;
	const credentialed = has_personal(event.request.headers, ['cookie', 'authorization']);
	if (typeof fetch === 'function')
		(event as { fetch: typeof fetch }).fetch = ((input, init) => {
			// Kit's fetch sends the visitor's cookies to its own origin and its subdomains
			if (credentialed && carries_cookies(event.url, input)) note('fetch:credentials');
			// oxlint-disable-next-line ogygia/ports -- Kit's own event.fetch, wrapped (the platform's goes through the network port)
			return fetch(input, init);
		}) as typeof fetch;

	const address = event.getClientAddress;
	if (typeof address === 'function') {
		addresses.set(event, address);
		(event as { getClientAddress: () => string }).getClientAddress = () => {
			note('client-address');
			return address();
		};
	}

	const platform = event.platform as Record<string, unknown> | undefined;
	if (platform && typeof platform === 'object')
		(event as { platform: unknown }).platform = per_request(
			platform,
			SHARED_PLATFORM,
			(key) => {
				if (key === 'context' || key === 'ctx') return SHARED_PLATFORM_CONTEXT;
				return null;
			},
			'platform',
			note
		);
}

/** `headers` holds any of `names` (or, with none given, any personal header). */
function has_personal(headers: Headers, names?: readonly string[]): boolean {
	if (names) return names.some((n) => Headers.prototype.has.call(headers, n));
	for (const [name] of Headers.prototype.entries.call(headers))
		if (is_personal_header(name)) return true;
	return false;
}

/** A request `fetch(input)` makes from a render at `page`: Kit sends it the visitor's cookies. */
function carries_cookies(page: URL, input: RequestInfo | URL): boolean {
	let target: URL;
	try {
		target = new URL(input instanceof Request ? input.url : String(input), page);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a URL Kit cannot fetch carries nothing
	} catch {
		return false;
	}
	if (target.origin === page.origin) return true;
	return target.protocol === page.protocol && target.hostname.endsWith(`.${page.hostname}`);
}

/** Watch `request`'s headers, and those of every clone of it. `vary`: notes a header the app
 *  lists with its value, and answers whether it did. */
function watch_request(
	request: Request,
	note: (input: string) => void,
	vary: ((name: string, value: string | null) => boolean) | null
): void {
	const headers = request.headers;
	const get = headers.get.bind(headers);
	const has = headers.has.bind(headers);
	headers.get = ((name: string) => {
		const value = get(name);
		if (vary?.(name.toLowerCase(), value)) return value;
		if (value !== null && is_personal_header(name)) note(`header:${name.toLowerCase()}`);
		return value;
	}) as typeof headers.get;
	headers.has = ((name: string) => {
		const there = has(name);
		if (vary?.(name.toLowerCase(), get(name))) return there;
		if (there && is_personal_header(name)) note(`header:${name.toLowerCase()}`);
		return there;
	}) as typeof headers.has;
	// reading them all (a copy into a new Headers or Request, entries, a loop) reads the personal ones
	const all = () => {
		if (has_personal(headers)) note('headers');
	};
	for (const method of ['entries', 'keys', 'values', 'forEach', Symbol.iterator] as const) {
		const original = (headers as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>)[
			method
		].bind(headers);
		(headers as unknown as Record<PropertyKey, unknown>)[method] = (...a: unknown[]) => {
			all();
			return original(...a);
		};
	}
	const clone = request.clone.bind(request);
	request.clone = () => {
		const copy = clone();
		watch_request(copy, note, vary);
		return copy;
	};
}

/** A view of `target` that notes a read of a member that is not its default and not `shared`;
 *  `inner(key)` names the shared members of a nested object to watch the same way. Functions are
 *  bound to their own object (a platform's methods check their receiver). */
function per_request(
	target: Record<string, unknown>,
	shared: ReadonlySet<string>,
	inner: (key: string) => ReadonlySet<string> | null,
	path: string,
	note: (input: string) => void
): Record<string, unknown> {
	return new Proxy(target, {
		get(t, prop) {
			const value = Reflect.get(t, prop, t);
			if (typeof prop !== 'string') return value;
			const nested = inner(prop);
			if (nested && value && typeof value === 'object')
				return per_request(
					value as Record<string, unknown>,
					nested,
					() => null,
					`${path}.${prop}`,
					note
				);
			if (!shared.has(prop) && !is_default_value(value)) note(`${path}.${prop}`);
			return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(t) : value;
		}
	});
}

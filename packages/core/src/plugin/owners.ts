/**
 * THE OWNER REGISTRY: who owns each vary, made once per `ogygia.handle({ vary, postrender })`.
 *
 * Every vary has one owner, found by its name's prefix: core's `cookie:` and `header:` (only the
 * names `vary.cookies` and `vary.headers` list), `visitor:` and `browser:`, the app's plugin owners
 * (`vary.owners`, each through its plugin's `ownerHandle`) and the page store's (`postrender.owners`).
 * One registry. Two owners that claim one vary are refused with `vary_owner_twice` when the handle
 * is made. An owned cookie is never a credential.
 *
 * The handle made last is the app's: its registry tells the read set which varies are keyed and
 * which cookies and headers it lists, and the one before it closes (a dev reload makes the handle
 * again). One global slot: a plugin package and core may load two copies of this module.
 */
import { scope, say, slot as shared, type Scope } from '@ogygia/machine';
import { OgygiaError, warn } from '../messages/server.ts';
import { set_listed_reads, set_vary_keyed, type Listed } from './reads.ts';
import type { Carrier, VaryOwner } from './vary.ts';
import type { ServerApp } from './index.ts';

declare const OWNER: unique symbol;
/** A plugin's vary owner as the app sees it: opaque, so its hooks are not callable from app code.
 *  Made by the plugin (`ownerHandle(owner)`). */
export interface VaryOwnerHandle {
	readonly [OWNER]: true;
	readonly prefix: string;
}
const OWNER_KEY = Symbol.for('ogygia.vary-owner');

/** The browser id's cookie (core's `browser:` owner). */
export const VID_COOKIE = 'og-vid';

/** How the browser id is minted: once, at origin, and read by an edge from `og-vary`. */
export interface VidMint {
	/** Days the cookie lives. Default 400. */
	readonly days: number;
	/** The consent cookie that must be present (with `value`, when given) for an id to be minted;
	 *  without it nothing is minted and every hashed decision reads control. */
	readonly requires?: { readonly cookie: string; readonly value?: string };
}

/** The default lifetime of `og-vid`, in days: the most a browser keeps a cookie (RFC 6265bis). */
export const VID_DAYS = 400;

interface OwnersSlot {
	by_handle: WeakMap<object, VaryOwner>;
	current: OwnerRegistry | null;
}
const slot = shared<OwnersSlot>({
	name: 'ogygia.vary-owners',
	version: 1,
	make: () => ({ by_handle: new WeakMap(), current: null })
});

/** A plugin's opaque handle for `owner`, to give the app for `ogygia.handle({ vary: { owners } })`. */
export function ownerHandle(owner: VaryOwner): VaryOwnerHandle {
	const handle = Object.freeze({
		[OWNER_KEY]: true,
		prefix: owner.prefix
	}) as never as VaryOwnerHandle;
	slot.by_handle.set(handle, owner);
	return handle;
}

/** The owner behind a handle `ownerHandle` made, or undefined. */
export function owner_of(handle: VaryOwnerHandle): VaryOwner | undefined {
	return slot.by_handle.get(handle);
}

/** The registry of the handle made last, or null before any. */
export function current_registry(): OwnerRegistry | null {
	return slot.current;
}

/** What a registry is made of: the handle's options. */
export interface RegistryOptions {
	readonly cookies?: readonly string[];
	readonly headers?: readonly string[];
	readonly query?: readonly string[];
	readonly inert?: readonly string[];
	readonly owners?: readonly VaryOwner[];
	/** The browser id's owner (`browser:`), made by the request model. */
	readonly browser: VaryOwner;
	/** The app gave a `vary`, `postrender`, `visitor` or `vid` option. */
	readonly opted: boolean;
}

/** A cookie pattern: a name, or a prefix ending in `*`. */
function matches(pattern: string, name: string): boolean {
	return pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : pattern === name;
}

/** Two cookie patterns that some name matches both of. */
function overlap(a: string, b: string): boolean {
	const ap = a.endsWith('*') ? a.slice(0, -1) : null;
	const bp = b.endsWith('*') ? b.slice(0, -1) : null;
	if (ap !== null && bp !== null) return ap.startsWith(bp) || bp.startsWith(ap);
	if (ap !== null) return b.startsWith(ap);
	if (bp !== null) return a.startsWith(bp);
	return a === b;
}

/** Query pairs in one order: by name, then by value (code units, as `URLSearchParams.sort`). */
function by_name_then_value(a: readonly [string, string], b: readonly [string, string]): number {
	if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
	if (a[1] === b[1]) return 0;
	return a[1] < b[1] ? -1 : 1;
}

/** The request's cookies as its header sends them, read past every watch (an owner's own read). */
export function request_cookies(request: Request): Map<string, string> {
	const out = new Map<string, string>();
	const header = Headers.prototype.get.call(request.headers, 'cookie');
	if (!header) return out;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq === -1) continue;
		const name = part.slice(0, eq).trim();
		if (name === '' || out.has(name)) continue;
		let raw = part.slice(eq + 1).trim();
		if (raw.charCodeAt(0) === 0x22 && raw.endsWith('"')) raw = raw.slice(1, -1);
		let value = raw;
		if (raw.includes('%'))
			try {
				value = decodeURIComponent(raw);
				// oxlint-disable-next-line ogygia/no-silent-failures -- a value that is not URI-encoded is read as it came, as Kit reads it
			} catch {}
		out.set(name, value);
	}
	return out;
}

/** The app's vary owners, one handle's. */
export class OwnerRegistry {
	/** Every owner, core's first: in this order each is asked to persist. */
	readonly owners: readonly VaryOwner[];
	/** The app opted into the request model (a `vary`, `postrender`, `visitor` or `vid` option). */
	readonly opted: boolean;
	readonly #cookies: ReadonlySet<string>;
	readonly #headers: ReadonlySet<string>;
	readonly #query: ReadonlySet<string>;
	readonly #inert: readonly string[];
	readonly #owned: readonly string[];
	readonly #scope: Scope = scope();
	#wired = false;
	readonly #inert_said = say({ max: 256 });

	constructor(o: RegistryOptions) {
		this.opted = o.opted;
		this.#cookies = new Set(o.cookies ?? []);
		this.#headers = new Set((o.headers ?? []).map((h) => h.toLowerCase()));
		this.#query = new Set(o.query ?? []);
		this.#inert = o.inert ?? [];
		const cookies = this.#cookies;
		const headers = this.#headers;
		const core: VaryOwner[] = [
			{
				prefix: 'cookie:',
				recompute: (request, name) => {
					const n = name.slice('cookie:'.length);
					return cookies.has(n) ? (request_cookies(request).get(n) ?? '') : undefined;
				},
				carrier: (name) => {
					const n = name.slice('cookie:'.length);
					return cookies.has(n) ? { edge: [{ cookie: n }] } : undefined;
				},
				inputs: (name, value) => {
					const n = name.slice('cookie:'.length);
					return cookies.has(n) ? { cookies: { [n]: value } } : undefined;
				}
			},
			{
				prefix: 'header:',
				recompute: (request, name) => {
					const n = name.slice('header:'.length);
					return headers.has(n)
						? (Headers.prototype.get.call(request.headers, n) ?? '')
						: undefined;
				},
				carrier: (name) => {
					const n = name.slice('header:'.length);
					return headers.has(n) ? { edge: [{ header: n }] } : undefined;
				},
				inputs: (name, value) => {
					const n = name.slice('header:'.length);
					return headers.has(n) ? { headers: { [n]: value } } : undefined;
				}
			},
			{ prefix: 'visitor:' },
			o.browser
		];
		const owners = [...core, ...(o.owners ?? [])];
		for (let i = 0; i < owners.length; i++)
			for (let j = i + 1; j < owners.length; j++) {
				const a = owners[i]!.prefix;
				const b = owners[j]!.prefix;
				if (a.startsWith(b) || b.startsWith(a))
					throw new OgygiaError('vary_owner_twice', { prefix: a, other: b, what: 'prefix' });
				for (const ca of owners[i]!.cookies ?? [])
					for (const cb of owners[j]!.cookies ?? [])
						if (overlap(ca, cb))
							throw new OgygiaError('vary_owner_twice', { prefix: ca, other: cb, what: 'cookie' });
			}
		this.owners = owners;
		this.#owned = owners.flatMap((owner) => owner.cookies ?? []);
	}

	/** The owner of the vary `name`: the one whose prefix it starts with. */
	owner(name: string): VaryOwner | undefined {
		for (const owner of this.owners) if (name.startsWith(owner.prefix)) return owner;
		return undefined;
	}

	/** A vary noted with a value is keyed: its owner can recompute it (core's cookie and header
	 *  owners, only the names the app lists). */
	keyed(name: string): boolean {
		if (name.startsWith('cookie:')) return this.#cookies.has(name.slice(7));
		if (name.startsWith('header:')) return this.#headers.has(name.slice(7));
		return this.owner(name)?.recompute !== undefined;
	}

	/** The carrier of a keyed vary; none for a vary its owner cannot recompute. */
	carrier(name: string): Carrier | undefined {
		if (!this.keyed(name)) return undefined;
		return this.owner(name)?.carrier?.(name);
	}

	/** A request is credentialed when it carries `authorization`, or a cookie that no owner owns
	 *  and that is neither listed in `vary.cookies` nor inert. */
	credentialed(request: Request): boolean {
		if (Headers.prototype.has.call(request.headers, 'authorization')) return true;
		for (const name of request_cookies(request).keys()) {
			if (this.#cookies.has(name)) continue;
			if (this.#owned.some((p) => matches(p, name))) continue;
			if (this.#inert.some((p) => matches(p, name))) continue;
			return true;
		}
		return false;
	}

	/** The URL's query split by `vary.query`: its listed parameters, sorted, and the names of the
	 *  rest. A listed query parameter is part of the resource, not a vary. */
	listedQuery(url: URL): { listed: [string, string][]; unlisted: string[] } {
		const listed: [string, string][] = [];
		const unlisted: string[] = [];
		for (const [k, v] of url.searchParams)
			if (this.#query.has(k)) listed.push([k, v]);
			else unlisted.push(k);
		listed.sort(by_name_then_value);
		return { listed, unlisted };
	}

	/** The union of the owners' `bypass` cookies. */
	bypass(): string[] {
		const out = new Set<string>();
		for (const owner of this.owners) for (const c of owner.bypass ?? []) out.add(c);
		return [...out];
	}

	/** What the read set asks of `vary.cookies`, `vary.headers` and `vary.inert`. */
	readonly listed: Listed = {
		cookie: (name) => this.#cookies.has(name),
		header: (name) => this.#headers.has(name),
		inert: (name) => this.#inert.some((p) => matches(p, name)),
		inert_read: (name) =>
			this.#inert_said.once(name, () => warn('inert_cookie_read', { cookie: name }))
	};

	/** Each owner's `wire`, once, as the handle is first used: `app_for` makes the plugin app it is
	 *  given, and the scope it gets lives as long as this registry. */
	wire(app_for: (owner: VaryOwner) => ServerApp<unknown>): void {
		if (this.#wired) return;
		this.#wired = true;
		for (const owner of this.owners) owner.wire?.(app_for(owner), this.#scope);
	}

	/** This registry becomes the app's; the one before it closes. */
	install(): void {
		const before = slot.current;
		slot.current = this;
		// (an app that opted into nothing reads as before: nothing keyed, nothing listed)
		set_vary_keyed(this.opted ? (name) => this.keyed(name) : null);
		set_listed_reads(this.opted ? this.listed : null);
		if (before !== null && before !== this) before.close();
	}

	/** Closes the scope its owners were wired with. */
	close(): void {
		this.#scope.close();
	}
}

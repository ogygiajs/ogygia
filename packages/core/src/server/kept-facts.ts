import {
	cache,
	clock,
	decisions,
	scope,
	type Decisions,
	world,
	type Cache,
	type Scope,
	type World
} from '@ogygia/machine';
import { createHash } from 'node:crypto';
import { sign } from './hmac.ts';
import { signing_key } from './signing-key.ts';
import { unwatched_personal_headers } from '../plugin/reads.ts';

/** How long a page view's facts are kept for its holes, ms: the longest a hole can render its page
 *  view's facts after a write this process does not hear of (one sent to another instance, from
 *  another address, or past ogygia's handle). */
export const FACTS_KEPT_MS = 5_000;

/** A request that may read kept facts, as {@link KEPT_FACTS_READ} reads it. `venue`: a GET hole,
 *  the page's holes in one batch POST, or a remote call (query or command) rendering for its page.
 *  `version`: `one` when every page-reading hole of the request carries one page version (`pv`),
 *  `none` when one carries none or two differ. */
export type KeptFactsAsk = { venue: 'hole' | 'batch' | 'remote'; version: 'one' | 'none' };

/** Which requests may render from kept facts: the one place that says it. */
export const KEPT_FACTS_READ: Decisions<KeptFactsAsk, boolean> = decisions({
	name: 'kept facts read',
	inputs: {
		venue: ['hole', 'batch', 'remote'],
		version: ['one', 'none']
	} as const,
	decide: (i) => i.venue !== 'remote' && i.version === 'one'
});

/** The most heap a process gives to page views' kept facts, in bytes. Each kept page view weighs
 *  {@link kept_weight}: what it holds is strings (its text, its address), so the weight
 *  counts their characters at two bytes each, plus a fixed share for the entry around them. */
export const FACTS_KEPT_BYTES = 16_000_000;
/** The heap one kept entry takes besides its strings: the cache's entry, the record, its fields. */
export const FACTS_KEPT_ENTRY_BYTES = 512;

/** The heap a kept page view takes, in bytes: its strings at two bytes a character (the most a
 *  string takes), and {@link FACTS_KEPT_ENTRY_BYTES}. */
export function kept_weight(address: string, kept: KeptPage): number {
	let chars = address.length + kept.text.length + kept.dates.length + (kept.route.id?.length ?? 0);
	for (const name in kept.params) chars += name.length + (kept.params[name]?.length ?? 0);
	return 2 * chars + FACTS_KEPT_ENTRY_BYTES;
}

/**
 * How a page's data is written for its version and its holes. `plain`: JSON of data that JSON
 * writes whole, Dates noted by place ({@link plain_facts}). `devalue`: devalue's text with the
 * app's transport, for the rest of the data devalue writes whole. `json`: its JSON, which can write
 * two different values alike (a Map, a Set), so it names a version and nothing is kept by it.
 */
export type FactsKind = 'plain' | 'devalue' | 'json';

const VERSION_LABEL: Readonly<Record<FactsKind, string>> = {
	plain: 'ogygia:page-version:plain',
	devalue: 'ogygia:page-version',
	json: 'ogygia:page-version:json'
};

/** The keyed version of a page's data: 64 bits of an HMAC under the region key, as 16 hex
 *  characters, of its text as `kind` wrote it (for `plain`, its text and its Dates' places). Two
 *  kinds never give one version. The same data gives the same version, so a refresh that changed
 *  nothing keeps every hole's address. */
export function facts_version(text: string, kind: FactsKind, dates = ''): string {
	const written = dates ? `${text}\n${dates}` : text;
	return sign(signing_key().secret, `${VERSION_LABEL[kind]}\n${written}`).slice(0, 16);
}

/** Page data as JSON (`text`), and the places of its Dates (`dates`: JSON of their key paths, `''`
 *  when there is none): `JSON.parse` of the text with each Date put back at its place
 *  ({@link revive_dates}) gives back what devalue would. */
export type PlainFacts = { text: string; dates: string };

const DATE_TO_JSON: unknown = Reflect.get(Date.prototype, 'toJSON');

/** Checks data against the values {@link plain_facts} writes, each object once, and counts its
 *  Dates. */
class PlainCheck {
	readonly #seen = new Set<object>();
	dates = 0;

	ok(v: unknown): boolean {
		switch (typeof v) {
			case 'string':
			case 'boolean':
				return true;
			case 'number':
				return Number.isFinite(v) && !Object.is(v, -0);
			case 'object':
				break;
			default:
				return false;
		}
		if (v === null) return true;
		if (this.#seen.has(v)) return false;
		this.#seen.add(v);
		const proto = Object.getPrototypeOf(v);
		if (proto === Array.prototype) {
			const list = v as unknown[];
			for (let i = 0; i < list.length; i++) if (!(i in list) || !this.ok(list[i])) return false;
			return true;
		}
		if (proto === Date.prototype) {
			const date = v as Date;
			if (date.toJSON !== DATE_TO_JSON || !Number.isFinite(date.getTime())) return false;
			this.dates++;
			return true;
		}
		if (proto !== Object.prototype || 'toJSON' in v) return false;
		if (Object.getOwnPropertySymbols(v).length !== 0) return false;
		const record = v as Record<string, unknown>;
		for (const key in record) if (key === '__proto__' || !this.ok(record[key])) return false;
		return true;
	}
}

type DatePath = (string | number)[];

function date_paths(v: unknown, at: DatePath, out: DatePath[]): void {
	if (v === null || typeof v !== 'object') return;
	if (Object.getPrototypeOf(v) === Date.prototype) {
		out.push(at.slice());
		return;
	}
	if (Array.isArray(v)) {
		for (let i = 0; i < v.length; i++) {
			at.push(i);
			date_paths(v[i], at, out);
			at.pop();
		}
		return;
	}
	const record = v as Record<string, unknown>;
	for (const key in record) {
		at.push(key);
		date_paths(record[key], at, out);
		at.pop();
	}
}

/**
 * `data` as {@link PlainFacts}, when that gives back what devalue would: only strings, booleans,
 * null, finite numbers but -0, arrays with no holes, Dates with a time, and objects whose
 * prototype is `Object.prototype` with no own `__proto__` or symbol key, each reached once, none
 * written by its own `toJSON`. Null for anything else (a Map, a class, undefined, a shared
 * object): devalue writes it, or refuses it as a lookup would.
 */
export function plain_facts(data: unknown): PlainFacts | null {
	const check = new PlainCheck();
	try {
		if (!check.ok(data)) return null;
		const text = JSON.stringify(data);
		if (check.dates === 0) return { text, dates: '' };
		const paths: DatePath[] = [];
		date_paths(data, [], paths);
		return { text, dates: JSON.stringify(paths) };
		// oxlint-disable-next-line ogygia/no-silent-failures -- data too deep to walk, or that throws as it is read: devalue writes it, or names it
	} catch {
		return null;
	}
}

/** `value`, parsed from a {@link PlainFacts} text, with each Date `dates` places put back. */
export function revive_dates(value: unknown, dates: string): unknown {
	if (!dates) return value;
	for (const path of JSON.parse(dates) as DatePath[]) {
		if (path.length === 0) {
			value = new Date(value as string);
			continue;
		}
		let at = value as Record<string | number, unknown>;
		for (let i = 0; i < path.length - 1; i++) at = at[path[i]] as Record<string | number, unknown>;
		const last = path[path.length - 1];
		at[last] = new Date(at[last] as string);
	}
	return value;
}

type Jar = [name: string, value: string][];

/** The cookies a `Cookie` header carries, as written (not decoded). */
export function cookie_jar(header: string | null): Jar {
	const jar: Jar = [];
	if (!header) return jar;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		const name = (eq === -1 ? '' : part.slice(0, eq)).trim();
		const value = (eq === -1 ? part : part.slice(eq + 1)).trim();
		if (name || value) jar.push([name, value]);
	}
	return jar;
}

/** `jar` with each `Set-Cookie` applied, as the browser's next request carries it: a cookie set
 *  replaces every one of its name, one already expired is gone. Its path and domain are not read:
 *  a cookie the next request does not carry makes a miss. */
export function jar_after(jar: Jar, set_cookies: readonly string[]): Jar {
	let next = jar;
	for (const line of set_cookies) {
		const parts = line.split(';');
		const pair = parts[0];
		const eq = pair.indexOf('=');
		if (eq === -1) continue;
		const name = pair.slice(0, eq).trim();
		const value = pair.slice(eq + 1).trim();
		let gone = false;
		for (let i = 1; i < parts.length; i++) {
			const attr = parts[i].trim();
			const at = attr.indexOf('=');
			const key = (at === -1 ? attr : attr.slice(0, at)).toLowerCase();
			const v = at === -1 ? '' : attr.slice(at + 1).trim();
			if (key === 'max-age' && Number(v) <= 0) gone = true;
			if (key === 'expires' && Date.parse(v) <= clock.wall()) gone = true;
		}
		next = next.filter(([n]) => n !== name);
		if (!gone) next.push([name, value]);
	}
	return next;
}

/** Who asks: a hash of what Kit's handle and loads see of the visitor: the cookies (`jar`), every
 *  personal header but `cookie` (in `jar`) and `referer` (it names the page, and a page and its
 *  holes send different ones), and the client address. */
export function visitor_of(jar: Jar, headers: Headers, address: string | null): string {
	const cookies = jar.map(([name, value]) => `${name}=${value}`).sort();
	const personal = unwatched_personal_headers(headers).filter(
		([name]) => name !== 'cookie' && name !== 'referer'
	);
	return createHash('sha256')
		.update(JSON.stringify([cookies, personal, address]), 'utf8')
		.digest('hex');
}

/** The browser that asks, as a write names it: its address and `user-agent`, the same on every
 *  request it sends (a request's cookies and headers can differ by its path and by who sends it).
 *  Coarser than {@link visitor_of}: every visitor it names is one browser. */
export function browser_of(headers: Headers, address: string | null): string {
	return createHash('sha256')
		.update(JSON.stringify([Headers.prototype.get.call(headers, 'user-agent'), address]), 'utf8')
		.digest('hex');
}

/** Where a page view's facts are kept: its visitor, page, version, and the key that made it. */
export function facts_address(visitor: string, page: URL, version: string): string {
	return `${signing_key().fp}\n${visitor}\n${page.origin}${page.pathname}${page.search}\n${version}`;
}

/** A page view's facts as kept: its data as `kind` wrote it ({@link FactsKind}; for `plain`, its
 *  Dates' places too), the route and params Kit matched (strings only: a hit copies them), the
 *  browser that viewed it and the write world's stamp when its render began. */
export type KeptPage = {
	text: string;
	kind: 'plain' | 'devalue';
	dates: string;
	route: { readonly id: string | null };
	params: Readonly<Record<string, string | undefined>>;
	browser: string;
	stamp: number;
};

/** The process's kept facts: bounded by heap, each kept {@link FACTS_KEPT_MS}, and out of date once
 *  their browser writes. */
export class KeptFacts {
	static #held: KeptFacts | undefined;
	static get(): KeptFacts {
		return (KeptFacts.#held ??= new KeptFacts());
	}
	static reset(): void {
		const held = KeptFacts.#held;
		KeptFacts.#held = undefined;
		if (held) held.#life.close();
	}
	readonly #life: Scope = scope();
	/** Moves for a browser each time it writes: a page view kept from before is out of date. */
	readonly #writes: World<string> = world.keyed<string>();
	readonly #kept: Cache<string, KeptPage> = cache<string, KeptPage>({
		name: 'kept page facts',
		max: FACTS_KEPT_BYTES,
		weigh: (kept, address) => kept_weight(address, kept),
		keep: FACTS_KEPT_MS,
		owner: this.#life
	});

	/** The write world now: a page render takes it when it begins. */
	now(): number {
		return this.#writes.stamp();
	}

	/** `browser` writes (a request that may change what the server holds begins, or ends): every
	 *  page view it kept before is out of date. */
	wrote(browser: string): void {
		this.#writes.bump([browser]);
	}

	/** Keeps `kept` at `address`. */
	keep(address: string, kept: KeptPage): void {
		this.#kept.set(address, kept);
	}

	/** The page view kept at `address`, if any and its browser wrote nothing since it began. */
	at(address: string): KeptPage | undefined {
		const kept = this.#kept.get(address);
		if (kept === undefined || this.#writes.fresh(kept.stamp, [kept.browser])) return kept;
		this.#kept.delete(address);
		return undefined;
	}
}

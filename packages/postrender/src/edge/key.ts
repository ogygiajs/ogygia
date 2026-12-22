/**
 * The one key grammar (§7.2): origin, the emulator and every edge half build and read keys with
 * these functions only, so a key one tier makes is the key every other tier compares.
 */
import { MAX_KEY_CHARS } from '../defaults.ts';
import { sha256_b64url } from '../hash.ts';

export { MAX_KEY_CHARS };

/** One vary and its value, in walk order. */
export type Walk = readonly (readonly [name: string, value: string])[];
/** `n`: a node read; `l`: a leaf lookup. "A node's answer is never a page: node and page objects
 *  never share a key, and a node read is answered with no body." */
export type Kind = 'n' | 'l';
/** The bypass key: no copy is read or stored under it. */
export const NO_CACHE = '!';

const ESCAPE_G = /%([0-9a-f]{2})/gi;
const UNRESERVED_RE = /^[A-Za-z0-9\-._~]$/;
const LONE_PERCENT_G = /%(?![0-9a-f]{2})/gi;
const PATH_ENCODED_G = /["#<>?`{}]|[^!-~]+/gu;
const SEMI_G = /;/g;
const HASH_RE = /^[0-9a-z]{1,13}$/;

/**
 * A path as the URL carries it, still encoded, in one spelling. An escape of an unreserved
 * character is decoded (`%7E` is `~`) and every other escape is written in upper case, so `%2f` and
 * `%2F` are one key and `a%2Fb` never meets `a/b`. A decoded path (`/fr/é`) is encoded as a URL
 * encodes it. The trailing slash is kept: `/fr/fr/` and `/fr/fr` are different documents.
 */
export function store_key(path: string): string {
	return path
		.replace(LONE_PERCENT_G, '%25')
		.replace(PATH_ENCODED_G, (c) => encodeURIComponent(c.toWellFormed()))
		.replace(ESCAPE_G, (escape, hex: string) => {
			const c = String.fromCharCode(parseInt(hex, 16));
			return UNRESERVED_RE.test(c) ? c : escape.toUpperCase();
		});
}

/** `encodeURIComponent`, plus `;` → `%3B`, so `;` only ever separates a vary's hash. */
export const enc = (s: string): string => encodeURIComponent(s).replace(SEMI_G, '%3B');

/** The resource a request names: its canonical path and every query parameter left after strip,
 *  sorted by name (stable for repeated names) and canonical, so `/list?page=2` and `/list` never
 *  share a key, and `?b=1&a=2` and `?a=2&b=1` always do. */
export function resourceKey(path: string, query: URLSearchParams): string {
	const pairs = [...query].sort((a, b) => by_name(a[0], b[0]));
	const base = store_key(path);
	if (pairs.length === 0) return base;
	return `${base}?${pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`;
}

const by_name = (a: string, b: string): number => {
	if (a === b) return 0;
	return a < b ? -1 : 1;
};

/** `kind + '.' + enc(resource)`, then `'&' + enc(name) + ';x' + hash + '=' + enc(value)` per vary. */
export function edgeKey(
	kind: Kind,
	resource: string,
	walk: Walk,
	hashes: readonly string[]
): string {
	const parts = [`${kind}.${enc(resource)}`];
	for (let i = 0; i < walk.length; i++) {
		const [name, value] = walk[i]!;
		parts.push(`${enc(name)};x${hashes[i] ?? ''}=${enc(value)}`);
	}
	return parts.join('&');
}

/** A parsed `og-key`. `hashed`: a key over `MAX_KEY_CHARS`, which names no values. */
export type EdgeKey =
	| { kind: Kind; resource: string; walk: Walk; hashes: readonly string[] }
	| { kind: Kind; hashed: string }
	| 'bypass';

const decode = (s: string): string | null => {
	try {
		return decodeURIComponent(s);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a malformed escape is not a key this grammar made: the caller treats it as no key
	} catch {
		return null;
	}
};

/** Reads an `og-key`; null when it is not one this grammar makes (the caller refuses it). */
export function parseKey(key: string): EdgeKey | null {
	if (key === NO_CACHE) return 'bypass';
	if (key.length > MAX_KEY_CHARS) return null;
	const kind = key[0];
	if ((kind !== 'n' && kind !== 'l') || key[1] !== '.') return null;
	if (key[2] === '~') {
		const hashed = key.slice(3);
		return /^[A-Za-z0-9_-]{22}$/.test(hashed) ? { kind, hashed } : null;
	}
	const parts = key.slice(2).split('&');
	const resource = decode(parts[0]!);
	if (resource === null || resource === '') return null;
	const walk: [string, string][] = [];
	const hashes: string[] = [];
	for (const p of parts.slice(1)) {
		const semi = p.indexOf(';x');
		const eq = p.indexOf('=', semi);
		if (semi <= 0 || eq < 0) return null;
		const name = decode(p.slice(0, semi));
		const hash = p.slice(semi + 2, eq);
		const value = decode(p.slice(eq + 1));
		if (name === null || value === null || !HASH_RE.test(hash)) return null;
		walk.push([name, value]);
		hashes.push(hash);
	}
	// a key whose re-encoding differs was not made by `edgeKey`: two spellings never name one copy
	if (edgeKey(kind, resource, walk, hashes) !== key) return null;
	return { kind, resource, walk, hashes };
}

/**
 * The key every tier uses: `full` when it is at most MAX_KEY_CHARS, else kind + '.~' +
 * base64url(SHA-256(full))[0..22]. SHA-256, not FNV: a cookie-sourced vary takes any value, so a
 * non-cryptographic hash would let a visitor craft a collision with another variant's key.
 */
export async function boundKey(full: string): Promise<string> {
	if (full.length <= MAX_KEY_CHARS) return full;
	return `${full[0]}.~${(await sha256_b64url(full)).slice(0, 22)}`;
}

/** `boundKey`'s rule for a backend's own key limit (`caps.maxKeyBytes`, KVS's 512 bytes): the key
 *  when its UTF-8 fits, else its first characters and the SHA-256 of the whole. */
export async function bound_to(key: string, max_bytes: number): Promise<string> {
	if (new TextEncoder().encode(key).length <= max_bytes) return key;
	const head = key.slice(0, Math.max(0, Math.floor((max_bytes - 48) / 4)));
	return `${head}#${await sha256_b64url(key)}`;
}

/** A normalized prefix: a leading slash, no trailing slash (except the root). */
export function normalize_prefix(prefix: string): string {
	let p = prefix.startsWith('/') ? prefix : `/${prefix}`;
	while (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
	return p;
}

/** Whether a resource id is in the subtree of a normalized prefix: `/fr/fr` holds `/fr/fr`,
 *  `/fr/fr/x` and `/fr/fr?page=2`, never `/fr/fright`. */
export function in_subtree(id: string, normalized: string): boolean {
	if (normalized === '/') return id.startsWith('/');
	return id === normalized || id.startsWith(`${normalized}/`) || id.startsWith(`${normalized}?`);
}

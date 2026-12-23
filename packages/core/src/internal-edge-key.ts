/**
 * `@ogygia/core/internal/edge-key`: the one `og-key` grammar. The page store's origin, its emulator
 * and every edge half build keys with `edgeKey`, and core's view ingest reads the key a CDN logged
 * with `parseKey`, so a key one tier makes is the key every other tier reads. It imports nothing,
 * so an edge bundle takes it as is and never pulls in core's server code.
 *
 * @packageDocumentation
 */

/** One vary and its value, in walk order. */
export type Walk = readonly (readonly [name: string, value: string])[];
/** `n`: a node read; `l`: a leaf lookup. A node's answer is never a page: node and page objects
 *  never share a key, and a node read is answered with no body. */
export type Kind = 'n' | 'l';
/** The bypass key: no copy is read or stored under it. */
export const NO_CACHE = '!';
/** Akamai caps a `PMUSER` name plus value at 1,024 characters; `PMUSER_OG_KEY` is 13 of them, and
 *  1,000 leaves margin. One length rule for every tier. */
export const MAX_KEY_CHARS = 1_000;

const SEMI_G = /;/g;
const HASH_RE = /^[0-9a-z]{1,13}$/;
const HASHED_RE = /^[A-Za-z0-9_-]{22}$/;

/** `encodeURIComponent`, plus `;` → `%3B`, so `;` only ever separates a vary's hash. */
const enc = (s: string): string => encodeURIComponent(s).replace(SEMI_G, '%3B');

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

/** Reads an `og-key`; null when it is not one `edgeKey` (or its hashed form) makes: a key with
 *  another spelling, a hash outside `[0-9a-z]{1,13}`, an empty resource or more than
 *  `MAX_KEY_CHARS` characters. The caller refuses it. */
export function parseKey(key: string): EdgeKey | null {
	if (key === NO_CACHE) return 'bypass';
	if (key.length > MAX_KEY_CHARS) return null;
	const kind = key[0];
	if ((kind !== 'n' && kind !== 'l') || key[1] !== '.') return null;
	if (key[2] === '~') {
		const hashed = key.slice(3);
		return HASHED_RE.test(hashed) ? { kind, hashed } : null;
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

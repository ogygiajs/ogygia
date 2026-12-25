/**
 * The hashes origin and every edge half share: FNV-1a for tags, source hashes and build ids (a
 * collision costs an over-purge, never a missed one), SHA-256 for long keys (a visitor can choose a
 * cookie-sourced value, so a key hash must resist a crafted collision, §7.2). Pure, with no import,
 * so an edge bundle takes it as is.
 *
 * @packageDocumentation
 */

/** FNV-1a over a string's UTF-16 code units, as core's `vary_tag` hashes a vary name, so an `og.v.`
 *  tag core files and one postrender purges are the same. */
export function fnv1a32(s: string): number {
	// oxlint-disable-next-line ogygia/one-hash -- the edge bundle imports no core module (§7.4), and a tag or source hash must be the same bytes at origin and at every edge
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
	return h >>> 0;
}

const FNV64_BASIS = 0xcbf29ce484222325n;
const FNV64_PRIME = 0x100000001b3n;
const MASK64 = 0xffffffffffffffffn;

/** FNV-1a 64 over a string's UTF-16 code units. Only build ids go through it (short strings). */
export function fnv1a64(s: string): bigint {
	let h = FNV64_BASIS;
	for (let i = 0; i < s.length; i++) h = ((h ^ BigInt(s.charCodeAt(i))) * FNV64_PRIME) & MASK64;
	return h;
}

/** `base36(fnv1a32(s))`: a tag's or a source hash's short form. */
export const h36 = (s: string): string => fnv1a32(s).toString(36);

const B64URL_PLUS_G = /\+/g;
const B64URL_SLASH_G = /\//g;
const B64_PAD_G = /=+$/;

/** Bytes as base64url, unpadded. */
export function base64url(bytes: Uint8Array): string {
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(B64URL_PLUS_G, '-').replace(B64URL_SLASH_G, '_').replace(B64_PAD_G, '');
}

/** SHA-256 of a string's UTF-8 bytes, as base64url: WebCrypto, which Node, Workers and EdgeWorkers
 *  all have (§22). */
export async function sha256_b64url(s: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
	return base64url(new Uint8Array(digest));
}

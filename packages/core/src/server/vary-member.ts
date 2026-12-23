/**
 * A vary's `og-vary` member (RFC 8941) and its source hash: pure, with no request and no state, so
 * the verdict, a page store teaching its edge (`og-chain`) and a test compute the same bytes.
 *
 * @packageDocumentation
 */
import { fnv1a32 } from '../contract/hash.ts';
import type { Carrier, EdgeSource } from '../plugin/vary.ts';
import type { VidMint } from '../plugin/owners.ts';

function sf_string(s: string): string {
	return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function sf_bytes(s: string): string {
	const bytes = new TextEncoder().encode(s);
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return `:${btoa(bin)}:`;
}

function source_params(s: EdgeSource, mint: VidMint): string {
	if ('pure' in s) {
		const need = s.key.mint === undefined ? undefined : mint.requires;
		const mc = need === undefined ? '' : `;mc=${sf_string(need.cookie)}`;
		const mv = need?.value === undefined ? '' : `;mv=${sf_string(need.value)}`;
		const m = s.key.mint === undefined ? '' : `;m=${mint.days}${mc}${mv}`;
		return `;p=${sf_bytes(JSON.stringify(s.pure))};k=${sf_string(s.key.cookie)}${m}`;
	}
	if ('entry' in s) return `;e=${sf_string(s.cookie)};r=${s.revision}`;
	if ('header' in s) return `;h=${sf_string(s.header)}`;
	return `;c=${sf_string(s.cookie)}`;
}

/** A vary's `og-vary` member without its hash: its name, then its edge sources as parameters in
 *  the order they are tried; bare when it has none. */
export function vary_member_bare(
	name: string,
	carrier: Carrier | undefined,
	mint: VidMint
): string {
	let m = sf_string(name);
	for (const s of carrier?.edge ?? []) m += source_params(s, mint);
	return m;
}

/** The hash of a vary's edge sources, as an edge returns it in its proof: `base36(fnv1a32)` of
 *  the canonical member. */
export function source_hash(name: string, carrier: Carrier | undefined, mint: VidMint): string {
	return fnv1a32(vary_member_bare(name, carrier, mint)).toString(36);
}

/** A vary's whole `og-vary` member: bare, or with its sources and `x`, their hash. */
export function vary_member(name: string, carrier: Carrier | undefined, mint: VidMint): string {
	const bare = vary_member_bare(name, carrier, mint);
	if ((carrier?.edge ?? []).length === 0) return bare;
	return `${bare};x=${sf_string(fnv1a32(bare).toString(36))}`;
}

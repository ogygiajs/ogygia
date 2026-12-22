/**
 * THE VERDICT (one writer): the cache headers of an answer, written by core alone, once, as the
 * answer leaves (hooks.ts `owned()`). Core alone writes `cache-control`; plugins never write it. A
 * page store says what it allows in `facts.grant`, and what the edge in front proved in
 * `facts.edge`; the app's own `cache-control` is recorded before any plugin ran.
 *
 * `VERDICT` picks the row from what the answer read and was told:
 *
 * - An answer that persists state is `private, no-store`.
 * - An app with no varies, no persisted state and no page store gets its headers as it set them.
 * - A keyed answer is public only when the edge that forwarded it proved every keyed vary origin
 *   read, with equal values and equal source hashes, on a connection whose edge proof held. A
 *   keyed answer is private unless its edge proved it, on every answer path. When the value an
 *   edge keyed on differs from the value origin decided, the answer is private and nothing is
 *   stored under that key. A URL with a listed query parameter is public only when the edge proved
 *   the resource it keyed.
 * - A proved public answer carries `Vary: og-key`, and its shared lifetime goes only to the header
 *   the proving edge reads, when its edge has one. A browser never gets a fresh public keyed copy:
 *   the answer carries `max-age=0`. A public answer never carries `Vary: Cookie`.
 * - A private keyed answer's `Vary` names what its keyed varies were read from, and nothing else.
 *   It keeps the app's `max-age` only when every keyed vary came from a cookie or the listed query.
 *   A keyed private answer keeps the `max-age` the app set before any plugin ran.
 * - No lifetime the verdict writes, fresh or stale, reaches past the earliest `changesAt` of the
 *   keyed varies.
 *
 * No stage after the verdict makes a private answer public. It is the last thing written. An
 * answer whose headers cannot be changed is rebuilt before core writes its headers.
 */
import { decisions, type Decisions } from '@ogygia/machine';
import { fnv1a32 } from '../contract/hash.ts';
import type { EdgeKey, Grant } from '../plugin/facts.ts';
import type { Carrier, EdgeSource } from '../plugin/vary.ts';
import type { VidMint } from '../plugin/owners.ts';

/** The verdict's rows. */
export type VerdictRow = 'personal' | 'unchanged' | 'granted' | 'no_store' | 'proved' | 'private';

/** The one table: which row an answer takes. `varies`: what it read (`keyed` counts a URL with a
 *  listed query parameter); `proved`: the edge's proof covers every keyed vary and the resource;
 *  `app`: the app's own `cache-control` (`closed`: it already said `private` or `no-store`). */
export type VerdictAsk = {
	personal: boolean;
	varies: 'none' | 'per_visitor' | 'keyed';
	grant: 'null' | 'grant' | 'refused';
	proved: boolean;
	app: 'none' | 'set' | 'closed';
};
export const VERDICT: Decisions<VerdictAsk, VerdictRow> = decisions({
	name: 'verdict',
	inputs: {
		personal: [false, true],
		varies: ['none', 'per_visitor', 'keyed'],
		grant: ['null', 'grant', 'refused'],
		proved: [false, true],
		app: ['none', 'set', 'closed']
	} as const,
	decide: (i): VerdictRow => {
		if (i.personal) return 'personal';
		if (i.varies === 'keyed')
			return i.grant === 'grant' && i.proved && i.app !== 'closed' ? 'proved' : 'private';
		if (i.grant === 'null') return 'unchanged';
		// (the app's own `cache-control` wins over a grant or a refusal)
		if (i.grant === 'grant') return i.app === 'none' ? 'granted' : 'unchanged';
		return i.app === 'none' ? 'no_store' : 'unchanged';
	}
});

/** Where a keyed vary's value came from, as a browser's cache sees it: a cookie (a whole one, an
 *  entry of one, a program over one), a header, the URL's listed query, or nothing the request
 *  carries (an origin-only rule). */
export type KeyedFrom =
	| { kind: 'cookie' }
	| { kind: 'header'; name: string }
	| { kind: 'query' }
	| { kind: 'bare' };

/** One keyed vary of an answer, with what its owner says of it. */
export interface KeyedVary {
	readonly name: string;
	readonly value: string;
	readonly carrier: Carrier | undefined;
	/** The epoch ms its value may change on its own (`changesAt`), or Infinity. */
	readonly changesAt: number;
}

/** Where a keyed vary came from: the first header source names a header; any other source is a
 *  cookie's; none is bare. */
export function keyed_from(carrier: Carrier | undefined): KeyedFrom[] {
	const edge = carrier?.edge ?? [];
	if (edge.length === 0) return [{ kind: 'bare' }];
	return edge.map((s) =>
		'header' in s ? { kind: 'header', name: s.header.toLowerCase() } : { kind: 'cookie' }
	);
}

// ── og-vary members (RFC 8941) ───────────────────────────────────────────────────────────────────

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

// ── the headers ──────────────────────────────────────────────────────────────────────────────────

type Directive = readonly [name: string, value: string | undefined];

function directives(cc: string | null | undefined): Directive[] {
	if (!cc) return [];
	const out: Directive[] = [];
	for (const part of cc.split(',')) {
		const t = part.trim();
		if (t === '') continue;
		const eq = t.indexOf('=');
		out.push(
			eq === -1
				? [t.toLowerCase(), undefined]
				: [t.slice(0, eq).trim().toLowerCase(), t.slice(eq + 1).trim()]
		);
	}
	return out;
}

function join(ds: readonly Directive[]): string {
	return ds.map(([n, v]) => (v === undefined ? n : `${n}=${v}`)).join(', ');
}

/** What the app's own `cache-control` says, as the table reads it. */
export function app_said(cc: string | null | undefined): 'none' | 'set' | 'closed' {
	const ds = directives(cc);
	if (ds.length === 0) return 'none';
	return ds.some(([n]) => n === 'private' || n === 'no-store') ? 'closed' : 'set';
}

/** The app's `max-age`, or null. */
function app_max_age(cc: string | null | undefined): string | null {
	for (const [n, v] of directives(cc)) if (n === 'max-age' && v !== undefined) return v;
	return null;
}

function vary_values(headers: Headers): string[] {
	const v = headers.get('vary');
	return v === null
		? []
		: v
				.split(',')
				.map((s) => s.trim())
				.filter((s) => s !== '');
}

function set_vary(headers: Headers, values: readonly string[]): void {
	if (values.length === 0) headers.delete('vary');
	else headers.set('vary', values.join(', '));
}

function add_vary(headers: Headers, add: readonly string[]): void {
	const have = vary_values(headers);
	const lower = new Set(have.map((v) => v.toLowerCase()));
	for (const a of add)
		if (!lower.has(a.toLowerCase())) {
			have.push(a);
			lower.add(a.toLowerCase());
		}
	set_vary(headers, have);
}

/** RFC 9213 targeted fields (`CDN-Cache-Control`, `<CDN>-CDN-Cache-Control`). */
const CDN_FIELD = /^(?:[a-z0-9-]+-)?cdn-cache-control$/i;

/** The fields only the answer path writes: the verdict's, the persist lines', the edge contract's. */
const CORE_FIELDS = new Set([
	'cache-control',
	'set-cookie',
	'vary',
	'surrogate-control',
	'og-vary',
	'og-bypass'
]);

/** Whether `name` (lowercase) is a field core writes on an answer with `grant`: an owner's header
 *  may not be one. */
export function core_writes(name: string, grant: Grant | null): boolean {
	if (CORE_FIELDS.has(name) || CDN_FIELD.test(name)) return true;
	return grant !== null && Object.keys(grant.headers).some((k) => k.toLowerCase() === name);
}

/** Seconds from `now` to `t`, rounded up; Infinity stays. */
export function seconds_until(t: number, now: number): number {
	return t === Infinity ? Infinity : Math.max(0, Math.ceil((t - now) / 1000));
}

/** Everything the verdict writes from. */
export interface VerdictInput {
	readonly row: VerdictRow;
	/** The answer's keyed varies (the listed query among them, as `query`). */
	readonly keyed: readonly KeyedFrom[];
	readonly grant: Grant | null;
	/** The app's `cache-control`, as recorded before any plugin ran. */
	readonly app: string | null;
	/** Seconds before the earliest `changesAt` of the keyed varies (Infinity: none). */
	readonly cap: number;
}

/** Writes the verdict's headers on `headers` (which must be mutable). */
export function write_verdict(headers: Headers, v: VerdictInput): void {
	switch (v.row) {
		case 'unchanged':
			return;
		case 'personal':
			headers.set('cache-control', 'private, no-store');
			add_vary(headers, ['Cookie']);
			return;
		case 'no_store':
			headers.set('cache-control', 'private, no-store');
			return;
		case 'granted': {
			const g = v.grant!;
			headers.set('cache-control', join(public_lifetimes(g, Infinity, false)));
			for (const [k, val] of Object.entries(g.headers)) headers.set(k, val);
			return;
		}
		case 'proved': {
			const g = v.grant!;
			headers.set(
				'cache-control',
				g.targeted === true ? 'private, max-age=0' : join(public_lifetimes(g, v.cap, true))
			);
			for (const [k, val] of Object.entries(g.headers)) headers.set(k, val);
			set_vary(
				headers,
				vary_values(headers).filter((x) => x.toLowerCase() !== 'cookie')
			);
			add_vary(headers, ['og-key']);
			return;
		}
		case 'private': {
			const outside = v.keyed.some((k) => k.kind === 'header' || k.kind === 'bare');
			const kept = directives(v.app).filter(
				([n]) =>
					n !== 'public' &&
					n !== 'private' &&
					n !== 's-maxage' &&
					n !== 'max-age' &&
					n !== 'proxy-revalidate'
			);
			const ma = outside ? '0' : app_max_age(v.app);
			const out: Directive[] = [['private', undefined], ...kept];
			if (ma !== null) out.push(['max-age', ma]);
			headers.set('cache-control', join(out));
			const cdn: string[] = [];
			for (const name of headers.keys()) if (CDN_FIELD.test(name)) cdn.push(name);
			for (const name of cdn) headers.delete(name);
			const surrogate = headers.get('surrogate-control');
			if (surrogate !== null) {
				const left = directives(surrogate).filter(([n]) => n !== 'max-age');
				if (left.length === 0) headers.delete('surrogate-control');
				else headers.set('surrogate-control', join(left));
			}
			const names: string[] = [];
			if (v.keyed.some((k) => k.kind === 'cookie')) names.push('Cookie');
			for (const k of v.keyed)
				if (k.kind === 'header' && !names.includes(k.name)) names.push(k.name);
			add_vary(headers, names);
			return;
		}
	}
}

/** A grant's lifetimes for every shared cache: `public`, `max-age=0` on a keyed answer (a browser
 *  never keeps a keyed copy fresh), `s-maxage` and the stale windows, each capped at `cap`. */
function public_lifetimes(g: Grant, cap: number, keyed: boolean): Directive[] {
	const min = (n: number) => String(Math.min(n, cap));
	const out: Directive[] = [['public', undefined]];
	if (keyed) out.push(['max-age', '0']);
	out.push(['s-maxage', min(g.sMaxage)]);
	if ((g.swr ?? 0) > 0) out.push(['stale-while-revalidate', min(g.swr!)]);
	if ((g.sie ?? 0) > 0) out.push(['stale-if-error', min(g.sie!)]);
	return out;
}

/** Whether `edge` proves the answer: on a proved connection, every keyed vary in it with the
 *  value origin read and this build's source hash, none bare, and (with a listed query) the
 *  resource origin computed, with no unlisted parameter. */
export function proved_by(
	edge: EdgeKey | null,
	proof: boolean,
	keyed: readonly KeyedVary[],
	mint: VidMint,
	query: { readonly resource: string; readonly listed: boolean; readonly unlisted: boolean }
): boolean {
	if (!proof || edge === null) return false;
	for (const k of keyed) {
		if ((k.carrier?.edge ?? []).length === 0) return false;
		if (edge.varies.get(k.name) !== k.value) return false;
		if (edge.sources.get(k.name) !== source_hash(k.name, k.carrier, mint)) return false;
	}
	if (query.listed && (query.unlisted || edge.resource !== query.resource)) return false;
	return true;
}

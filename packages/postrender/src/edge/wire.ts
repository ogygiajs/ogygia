/**
 * The wire formats between origin and an edge half (§9): `og-vary` members, `og-chain`,
 * `og-bypass`, `og-strip`, `og-edge-cache` and the node answer. Each is written and read here only,
 * so origin and every half agree byte for byte.
 *
 * A member is an RFC 8941 item: the vary's name as a string, then its sources as parameters in the
 * order they are tried (`c`, `h`, `e`+`r`, `p`+`k`+`m`+`mc`+`mv`), then `x`, the source hash, and on
 * `og-chain` `at`, the node key the member is filed under. Parameters are kept in order and may
 * repeat (two cookie sources are two `c`), which a generic RFC 8941 parser would collapse; this one
 * keeps them.
 */
import { h36 } from '../hash.ts';
import type { EdgeNode, EdgeNodeSource, MintRule, NodeRead } from './walk.ts';

/** A program is data for a fixed interpreter, at most this many bytes (§7.4). */
export const PROGRAM_MAX_BYTES = 512;

const SF_STRING_RE = /^[\x20-\x7e]*$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** An RFC 8941 string, or null when `s` holds a character a string cannot carry. */
export function sf_string(s: string): string | null {
	if (!SF_STRING_RE.test(s)) return null;
	return `"${s.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

const to_b64 = (s: string): string => {
	let bin = '';
	for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
	return btoa(bin);
};
const from_b64 = (s: string): string | null => {
	if (!B64_RE.test(s)) return null;
	try {
		const bin = atob(s);
		return new TextDecoder('utf-8', { fatal: true }).decode(
			Uint8Array.from(bin, (c) => c.charCodeAt(0))
		);
		// oxlint-disable-next-line ogygia/no-silent-failures -- not base64 of UTF-8: the member is unreadable and the caller drops it
	} catch {
		return null;
	}
};

/** One parameter value as read: a string, a number, a byte sequence, a token or a bare `true`. */
type Bare =
	| { t: 'str'; v: string }
	| { t: 'num'; v: number }
	| { t: 'bytes'; v: string }
	| { t: 'tok'; v: string }
	| { t: 'true' };
type Item = { bare: Bare; params: (readonly [string, Bare])[] };

/** Reads an RFC 8941 list into items, keeping parameter order and repeats; null when malformed. */
export function parse_list(s: string): Item[] | null {
	let i = 0;
	const ws = () => {
		while (s[i] === ' ' || s[i] === '\t') i++;
	};
	const bare = (): Bare | null => {
		const c = s[i];
		if (c === '"') {
			let out = '';
			i++;
			while (i < s.length) {
				const ch = s[i++]!;
				if (ch === '\\') {
					const nx = s[i++];
					if (nx !== '"' && nx !== '\\') return null;
					out += nx;
				} else if (ch === '"') return { t: 'str', v: out };
				else if (ch < ' ' || ch > '~') return null;
				else out += ch;
			}
			return null;
		}
		if (c === ':') {
			const end = s.indexOf(':', i + 1);
			if (end < 0) return null;
			const v = s.slice(i + 1, end);
			i = end + 1;
			return { t: 'bytes', v };
		}
		const num = /^-?\d{1,15}(\.\d{1,3})?/.exec(s.slice(i));
		if (num) {
			i += num[0].length;
			return { t: 'num', v: Number(num[0]) };
		}
		const tok = /^[A-Za-z*][A-Za-z0-9:/!#$%&'*+\-.^_`|~]*/.exec(s.slice(i));
		if (tok) {
			i += tok[0].length;
			return { t: 'tok', v: tok[0] };
		}
		return null;
	};
	const out: Item[] = [];
	ws();
	if (i >= s.length) return out;
	for (;;) {
		ws();
		const b = bare();
		if (b === null) return null;
		const params: (readonly [string, Bare])[] = [];
		while (s[i] === ';') {
			i++;
			ws();
			const key = /^[a-z*][a-z0-9_.*-]*/.exec(s.slice(i));
			if (!key) return null;
			i += key[0].length;
			let v: Bare = { t: 'true' };
			if (s[i] === '=') {
				i++;
				const pv = bare();
				if (pv === null) return null;
				v = pv;
			}
			params.push([key[0], v]);
		}
		out.push({ bare: b, params });
		ws();
		if (i >= s.length) return out;
		if (s[i] !== ',') return null;
		i++;
	}
}

/** The canonical member: name and sources, no `x`, no `at`. Null when a value cannot be written
 *  (a non-ASCII name, a program over `PROGRAM_MAX_BYTES`): the vary then has no edge source. */
function canonical(name: string, sources: readonly EdgeNodeSource[]): string | null {
	const n = sf_string(name);
	if (n === null) return null;
	const out = [n];
	for (const s of sources) {
		if ('entry' in s) {
			const c = sf_string(s.cookie);
			if (c === null || s.entry !== name || !Number.isSafeInteger(s.revision)) return null;
			out.push(`e=${c};r=${s.revision}`);
		} else if ('pure' in s) {
			const prog = JSON.stringify(s.pure);
			if (new TextEncoder().encode(prog).length > PROGRAM_MAX_BYTES) return null;
			const k = sf_string(s.key.cookie);
			if (k === null) return null;
			out.push(`p=:${to_b64(prog)}:;k=${k}`);
			const m = s.key.mint;
			if (m !== undefined) {
				if (!Number.isSafeInteger(m.days) || m.days < 0) return null;
				out.push(`m=${m.days}`);
				if (m.consent !== undefined) {
					const mc = sf_string(m.consent.cookie);
					if (mc === null) return null;
					out.push(`mc=${mc}`);
					if (m.consent.value !== undefined) {
						const mv = sf_string(m.consent.value);
						if (mv === null) return null;
						out.push(`mv=${mv}`);
					}
				}
			}
		} else if ('cookie' in s) {
			const c = sf_string(s.cookie);
			if (c === null) return null;
			out.push(`c=${c}`);
		} else {
			const h = sf_string(s.header.toLowerCase());
			if (h === null) return null;
			out.push(`h=${h}`);
		}
	}
	return out.join(';');
}

/** The source hash `x`: base36(fnv1a32(the canonical member without `x`)). */
export function member_hash(name: string, sources: readonly EdgeNodeSource[]): string {
	return h36(canonical(name, sources) ?? sf_string(name) ?? name);
}

/** One `og-vary` member: the canonical member and its `x`. A vary whose sources cannot be written
 *  is sent bare (no edge source), so the edge stops there and the page is private at the edge. */
export function serializeMember(name: string, sources: readonly EdgeNodeSource[]): string {
	const c = canonical(name, sources);
	if (c !== null) return `${c};x="${h36(c)}"`;
	const bare = sf_string(name) ?? sf_string(encodeURIComponent(name))!;
	return `${bare};x="${h36(bare)}"`;
}

/** Reads one parsed item as a node; null when it is not a member this grammar writes. */
function node_of(item: Item, bypass: readonly string[]): { node: EdgeNode; at?: string } | null {
	if (item.bare.t !== 'str') return null;
	const name = item.bare.v;
	const sources: EdgeNodeSource[] = [];
	let hash: string | undefined;
	let at: string | undefined;
	const ps = item.params;
	for (let j = 0; j < ps.length; j++) {
		const [k, v] = ps[j]!;
		const next = (key: string): Bare | undefined =>
			ps[j + 1]?.[0] === key ? ps[++j]![1] : undefined;
		if (k === 'c' && v.t === 'str') sources.push({ cookie: v.v });
		else if (k === 'h' && v.t === 'str') sources.push({ header: v.v });
		else if (k === 'e' && v.t === 'str') {
			const r = next('r');
			if (r?.t !== 'num') return null;
			sources.push({ cookie: v.v, entry: name, revision: r.v });
		} else if (k === 'p' && v.t === 'bytes') {
			const text = from_b64(v.v);
			const kk = next('k');
			if (text === null || kk?.t !== 'str') return null;
			let program: unknown;
			try {
				program = JSON.parse(text);
				// oxlint-disable-next-line ogygia/no-silent-failures -- a program that is not JSON is not one origin wrote: no source here
			} catch {
				return null;
			}
			if (
				typeof program !== 'object' ||
				program === null ||
				typeof (program as { kind?: unknown }).kind !== 'string'
			)
				return null;
			const m = next('m');
			let mint: MintRule | undefined;
			if (m !== undefined) {
				if (m.t !== 'num') return null;
				const mc = next('mc');
				const mv = mc ? next('mv') : undefined;
				if (mc !== undefined && mc.t !== 'str') return null;
				if (mv !== undefined && mv.t !== 'str') return null;
				const consent =
					mv?.t === 'str' && mc?.t === 'str' ? { cookie: mc.v, value: mv.v } : undefined;
				if (mc?.t !== 'str') mint = { days: m.v };
				else mint = { days: m.v, consent: consent ?? { cookie: mc.v } };
			}
			sources.push({
				pure: program as EdgeNodeSource & { kind: string },
				key: mint ? { cookie: kk.v, mint } : { cookie: kk.v }
			} as EdgeNodeSource);
		} else if (k === 'x' && v.t === 'str') hash = v.v;
		else if (k === 'at' && v.t === 'str') at = v.v;
		else return null;
	}
	if (hash === undefined) return null;
	const node: EdgeNode = { name, sources, hash, bypass };
	return at === undefined ? { node } : { node, at };
}

/** Reads one `og-vary` member (a node answer's), with the root's `og-bypass` when given. */
export function parseMember(s: string, bypass: readonly string[] = []): EdgeNode | null {
	const items = parse_list(s);
	if (items === null || items.length !== 1) return null;
	return node_of(items[0]!, bypass)?.node ?? null;
}

/** One node of origin's walk, for `og-chain`: the member and the node key (without `n.`). */
export interface ChainNode {
	readonly at: string;
	readonly name: string;
	readonly sources: readonly EdgeNodeSource[];
}

const at_param = (at: string): string => sf_string(at) ?? `"${encodeURIComponent(at)}"`;

/** `og-chain`: every node of origin's walk, root first, each with `at`, then `leaf;at=<…>`. */
export function serializeChain(nodes: readonly ChainNode[], leaf_at: string): string {
	return [
		...nodes.map((n) => `${serializeMember(n.name, n.sources)};at=${at_param(n.at)}`),
		`leaf;at=${at_param(leaf_at)}`
	].join(', ');
}

/** A parsed `og-chain`: what a 'put' edge files under each `n.` key (before `boundKey`). */
export interface Chain {
	readonly nodes: readonly { readonly key: string; readonly node: EdgeNode }[];
	readonly leaf: string;
}

/** Reads `og-chain` (with the root's `og-bypass`); null when malformed, so nothing is learned. */
export function parseChain(s: string, bypass: readonly string[] = []): Chain | null {
	const items = parse_list(s);
	if (items === null || items.length === 0) return null;
	const last = items[items.length - 1]!;
	const leaf_at = last.params.find(([k]) => k === 'at')?.[1];
	if (last.bare.t !== 'tok' || last.bare.v !== 'leaf' || leaf_at?.t !== 'str') return null;
	const nodes: { key: string; node: EdgeNode }[] = [];
	for (let j = 0; j < items.length - 1; j++) {
		const r = node_of(items[j]!, j === 0 ? bypass : []);
		if (r === null || r.at === undefined) return null;
		nodes.push({ key: `n.${r.at}`, node: r.node });
	}
	return { nodes, leaf: `n.${leaf_at.v}` };
}

/** `og-bypass`: the root's bypass cookies (the union of owners' `bypass`). */
export function serializeBypass(cookies: readonly string[]): string {
	return cookies.flatMap((c) => sf_string(c) ?? []).join(', ');
}

export function parseBypass(s: string | null | undefined): readonly string[] {
	if (!s) return [];
	const items = parse_list(s);
	if (items === null) return [];
	return items.flatMap((i) => (i.bare.t === 'str' ? [i.bare.v] : []));
}

/** `og-strip`: the edge's strip list, sent on every forwarded miss. */
export const serializeStrip = (strip: readonly string[]): string => strip.join(',');
export const parseStrip = (s: string | null | undefined): readonly string[] =>
	s
		? s
				.split(',')
				.map((p) => p.trim())
				.filter(Boolean)
		: [];

/** A leaf's absolute freshness, in `og-edge-cache` (§9.3): read by the Cloudflare half only. */
export interface EdgeCacheField {
	readonly ttl: number;
	readonly swr: number;
	readonly sie: number;
	/** Epoch ms; Infinity when no `changesAt`. */
	readonly until: number;
	/** Epoch ms: when the render read its data; every age counts from it. */
	readonly read: number;
}

/** `ttl=T, swr=S, sie=E, until=<epoch s>, read=<epoch s>`; `until` left out when there is none. */
export function serializeEdgeCache(f: EdgeCacheField): string {
	const parts = [`ttl=${f.ttl}`, `swr=${f.swr}`, `sie=${f.sie}`];
	if (Number.isFinite(f.until)) parts.push(`until=${Math.floor(f.until / 1000)}`);
	parts.push(`read=${Math.floor(f.read / 1000)}`);
	return parts.join(', ');
}

export function parseEdgeCache(s: string | null | undefined): EdgeCacheField | null {
	if (!s) return null;
	const got = new Map<string, number>();
	for (const part of s.split(',')) {
		const m = /^\s*([a-z]+)=(\d{1,15})\s*$/.exec(part);
		if (!m) return null;
		got.set(m[1]!, Number(m[2]));
	}
	const ttl = got.get('ttl');
	const swr = got.get('swr');
	const sie = got.get('sie');
	const read = got.get('read');
	if (ttl === undefined || swr === undefined || sie === undefined || read === undefined)
		return null;
	const until = got.get('until');
	return { ttl, swr, sie, until: until === undefined ? Infinity : until * 1000, read: read * 1000 };
}

/** The node answer's headers (§9.4): a 204 with no body. `unknown` is never cached. */
export function nodeAnswerHeaders(
	read: NodeRead,
	member: string | null,
	bypass: readonly string[]
): Record<string, string> {
	if (read === null) return { 'og-node': 'unknown', 'cache-control': 'no-store' };
	if (read === 'leaf') return { 'og-leaf': '1' };
	const h: Record<string, string> = { 'og-node': '1', 'og-vary': member ?? '' };
	if (bypass.length > 0) h['og-bypass'] = serializeBypass(bypass);
	return h;
}

/** Reads a node answer: a node, the leaf marker, or null (unknown, or not a node answer). */
export function readNodeAnswer(
	status: number,
	header: (name: string) => string | null | undefined
): NodeRead {
	if (status !== 204) return null;
	if (header('og-leaf') === '1') return 'leaf';
	if (header('og-node') !== '1') return null;
	const member = header('og-vary');
	return member ? parseMember(member, parseBypass(header('og-bypass'))) : null;
}

/** The canonical node URL: `<endpoint>/postrender/node?key=<n.…>&path=<path>`, in that order. */
export const node_url = (endpoint: string, key: string, path: string): string =>
	`${endpoint.replace(/\/+$/, '')}/postrender/node?key=${encodeURIComponent(key)}&path=${encodeURIComponent(path)}`;

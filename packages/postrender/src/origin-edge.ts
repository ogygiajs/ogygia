/**
 * Origin's side of the edge (§7.8, §9.3–§9.5): the `og-*` headers it reads, the key proof, node
 * answers, `og-chain` and the keyed answer's headers. The page store's request hook reads the
 * headers through `read_edge_headers`; the edge conformance kit and the emulators use the rest.
 * Nothing here decides a grant on its own.
 *
 * "The edge deletes every `og-` header a request comes with, and origin reads `og-key` and
 * `og-rid` only on a connection whose edge proof held."
 *
 * @packageDocumentation
 */
import { NO_CACHE, boundKey, edgeKey, parseKey, type Walk } from './edge/key.ts';
import { parseStrip, nodeAnswerHeaders, serializeChain, serializeMember } from './edge/wire.ts';
import type { EdgeNodeSource } from './edge/walk.ts';

/** What origin reads of the edge's headers: nothing unless the connection's edge proof held. */
export interface EdgeHeaders {
	readonly key: string | null;
	readonly rid: string | null;
	readonly strip: readonly string[];
}

const NONE: EdgeHeaders = { key: null, rid: null, strip: [] };

export function read_edge_headers(
	header: (name: string) => string | null | undefined,
	proven: boolean
): EdgeHeaders {
	if (!proven) return NONE;
	return {
		key: header('og-key') ?? null,
		rid: header('og-rid') ?? null,
		strip: parseStrip(header('og-strip'))
	};
}

/** Origin's own walk of a request: the resource, every vary the page read with origin's value,
 *  and each vary's source hash, in walk order. */
export interface OriginWalk {
	readonly resource: string;
	readonly walk: Walk;
	readonly hashes: readonly string[];
}

/** Why a forwarded key is not a proof. */
export type ProofRefused =
	| 'none'
	| 'bypass'
	| 'unreadable'
	| 'kind'
	| 'resource'
	| 'cover'
	| 'deeper'
	| 'value'
	| 'hash'
	| 'hashed';

/**
 * The key proof (§7.8): the forwarded key is exactly the leaf key of origin's own walk. "A copy the
 * edge serves under a key is the page origin rendered for that key's values, by the program that
 * key names." "An answer
 * is public only when the key the edge forwarded names origin's own values and source hashes, on a
 * connection whose edge proof held." "No node can make a wrong answer public: a node only chooses
 * the key the edge looks up, and origin grants only a key that covers every vary the page read."
 * "An edge that walks an older program's node makes keys origin refuses: it costs a trip to origin
 * and a private answer, never a wrong page."
 */
export async function prove_key(
	key: string | null,
	origin: OriginWalk
): Promise<{ readonly ok: true } | { readonly ok: false; readonly why: ProofRefused }> {
	if (key === null) return { ok: false, why: 'none' };
	if (key === NO_CACHE) return { ok: false, why: 'bypass' };
	const k = parseKey(key);
	if (k === null || k === 'bypass') return { ok: false, why: 'unreadable' };
	if (k.kind !== 'l') return { ok: false, why: 'kind' };
	if ('hashed' in k) {
		const mine = await boundKey(edgeKey('l', origin.resource, origin.walk, origin.hashes));
		return mine === key ? { ok: true } : { ok: false, why: 'hashed' };
	}
	if (k.resource !== origin.resource) return { ok: false, why: 'resource' };
	if (k.walk.length < origin.walk.length) return { ok: false, why: 'cover' };
	if (k.walk.length > origin.walk.length) return { ok: false, why: 'deeper' };
	for (let i = 0; i < origin.walk.length; i++) {
		const [name, value] = origin.walk[i]!;
		if (k.walk[i]![0] !== name || k.walk[i]![1] !== value) return { ok: false, why: 'value' };
		if (k.hashes[i] !== origin.hashes[i]) return { ok: false, why: 'hash' };
	}
	return { ok: true };
}

/** One node of origin's walk, as it teaches the edge. */
export interface OriginNode {
	readonly name: string;
	readonly sources: readonly EdgeNodeSource[];
}

/** `og-chain` of origin's walk: each node at its `n.` key's prefix, then the leaf (§9.5). "With no
 *  page changing, a visitor who asks again is served by the edge within two trips to origin: the
 *  first teaches the edge the node, the second stores the page." */
export function chain_header(
	resource: string,
	walk: Walk,
	hashes: readonly string[],
	nodes: readonly OriginNode[]
): string {
	const at = (depth: number): string =>
		edgeKey('n', resource, walk.slice(0, depth), hashes.slice(0, depth)).slice(2);
	return serializeChain(
		nodes.map((n, i) => ({ at: at(i), name: n.name, sources: n.sources })),
		at(nodes.length)
	);
}

/** A node answer (§9.4): a 204 with no body, the node origin reads at a key's prefix (null:
 *  unknown, never cached). */
export function node_answer(
	read: OriginNode | 'leaf' | null,
	bypass: readonly string[] = []
): { status: 204; headers: Record<string, string> } {
	if (read === null || read === 'leaf')
		return { status: 204, headers: nodeAnswerHeaders(read, null, []) };
	const member = serializeMember(read.name, read.sources);
	return {
		status: 204,
		headers: nodeAnswerHeaders({ ...read, hash: '', bypass }, member, bypass)
	};
}

/** `Vary` with `og-key` added: "A proved public answer carries `Vary: og-key`, so a cache in front
 *  of origin that keys by URL never keeps it for every key." */
export function keyed_vary(vary: string | null): string {
	const names = (vary ?? '')
		.split(',')
		.map((v) => v.trim())
		.filter(Boolean);
	if (names.some((n) => n === '*' || n.toLowerCase() === 'og-key')) return names.join(', ');
	return [...names, 'og-key'].join(', ');
}

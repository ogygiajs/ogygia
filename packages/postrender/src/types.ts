/**
 * The page store's types that do not need the request model: freshness, the stored entry, the
 * backend, the edge target and its grant, the bus (spec §3.1, §3.6, §11.1, §11.2, §15).
 */
import type { Scope } from '@ogygia/machine';
import type {
	BackendCaps,
	EdgeHit,
	MetaStore,
	Resource,
	VaryBackend,
	VaryEntry
} from '@ogygia/core/plugin';
import type { ViewDrop } from './core-seam.ts';

export type { BackendCaps, MetaStore, Resource, VaryBackend, VaryEntry };
export type { EdgeHit, ViewDrop };

export interface Freshness {
	/** Seconds a leaf is fresh. Default `DEFAULT_TTL_SEC`. Clamped to [1, `TTL_MAX_SEC`] (§6.5). */
	ttl?: number;
	/** Seconds past `ttl` a leaf may be served while one refresh replaces it. Default
	 *  `DEFAULT_SWR_SEC` (0: opt-in). Granted only to edges whose refreshes are marked (§6.6). */
	swr?: number;
	/** Seconds past `ttl + swr` a leaf may be served while renders of it fail (5xx, throw, cut;
	 *  never 404/410). Default `DEFAULT_SIE_SEC`. `0` turns it off. */
	sie?: number;
}

/** How origin knows a request came through an edge half (§10). */
export interface EdgeProof {
	readonly name: string;
	/** SHA-256 fingerprints (lower-case hex) of the client certificates the CDNs present. `check()`
	 *  compares them with the certificate each CDN is configured with. */
	readonly pins: readonly string[];
	/** Pure: reads the connection (or the verifying proxy's header) and never throws. */
	prove(request: Request, platform: unknown): EdgeProven;
}
export type EdgeProven =
	| { readonly ok: true; readonly pin: string }
	| {
			readonly ok: false;
			readonly why: 'no_tls' | 'no_cert' | 'unverified' | 'unpinned' | 'no_proxy_header';
	  };

export interface PageEntry {
	/** The full resource id this leaf answers (`host` + kind + id). A read whose requested id
	 *  differs is a miss (`postrender_id_mismatch`), wherever ids are hashed into backend keys. */
	readonly resource: string;
	readonly status: 200 | 301 | 308;
	/** Shared headers only (no Set-Cookie, no og-*). */
	readonly headers: Readonly<Record<string, string>>;
	/** The stored bytes; the stored marker is in them (§6.4). */
	readonly body: string;
	/** Over body + tags (§6.4). */
	readonly etag: string;
	/** Wall ms: the ticket's start, when the render read its data; every tier ages from it. */
	readonly read: number;
	/** Narrowed and capped. */
	readonly fresh: Required<Freshness>;
	/** Wall ms: the `changesAt` cap (Infinity when none). */
	readonly until: number;
	/** Index tags (§12.1). */
	readonly tags: readonly string[];
	/** Wall ms of the last failed render (starts sie). */
	readonly failed?: number;
}

/** A backend is core's `VaryBackend` plus a name (§11.1): one interface serves the page store, the
 *  region render cache and the peer-doc cache. */
export interface Backend<E = PageEntry> extends VaryBackend<E> {
	readonly name: string;
}

/** Tells every origin process of an eviction, for in-process tiers (§15). */
export interface Bus {
	publish(message: string): Promise<void>;
	/** Unsubscribed when `owner` closes. */
	subscribe(on: (message: string) => void, owner: Scope): void;
}

export interface EdgeCaps {
	/** How its edge half reads nodes: 'put' (the function writes its own cache, learns og-chain),
	 *  'subrequest' (cached node URL), 'kv' (published), 'none' (no request-time reads, §8.5). */
	readonly nodes: 'put' | 'subrequest' | 'kv' | 'none';
	readonly tags: {
		/** The response header the CDN files tags from. */
		readonly header: string;
		/** Per object. */
		readonly max: number;
		/** Per tag (Akamai 128, CloudFront 256, Cloudflare 1024). */
		readonly maxTagBytes: number;
		readonly maxHeaderBytes: number;
	};
	readonly purge: {
		/** Tags per API call. */
		readonly perCall: number;
		/** Sustained. */
		readonly perSecond: number;
		/** CloudFront: 3,000. */
		readonly inProgress?: number;
		/** Typical time to effect (read-your-writes window, §13.5). */
		readonly latencyMs: number;
	};
	/** The longest a fill that began before a purge may still be stored after it. It must be an
	 *  upper bound by construction: the half refuses older fills, or `check()` derives it from the
	 *  CDN's origin timeouts (§12.4). */
	readonly maxFillMs: number;
	/** Where its cache reads freshness. */
	readonly freshness: 'targeted' | 'cache-control' | 'function';
	/** Stale serving: `sie` honoured; `swr` granted only when the CDN's background refresh reaches
	 *  origin marked `x-ogygia-purpose: warm` (§6.6). */
	readonly stale: { readonly sie: boolean; readonly swr: 'marked' | 'unmarked' | 'none' };
	readonly esi: 'native' | 'function' | 'none';
	/** Views from the CDN's logs only (owner ruling Q5); `'none'`: no exposure from edge hits. */
	readonly views: 'log' | 'none';
	/** The log record's field and how the target's log lines are read (§17.9). */
	readonly log?: LogCaps;
	readonly prefixPurge: boolean;
	readonly kvBytes?: number;
}
export interface LogCaps {
	/** `LOG_RECORD_BYTES` for the field the record rides in. */
	readonly recordBytes: number;
	/** Where the rid comes from: the record, the CDN's own log field, or nowhere. */
	readonly requestId: 'record' | 'cdn' | 'none';
	/** One CDN log line → one visitor-request view, or why it is not one. */
	parse(line: string): ParsedLine;
	/** A log line that holds several requests' records (a Cloudflare invocation: the page's, then
	 *  its holes') → one line each, in order, for `parse`. Absent: every line is one. */
	lines?(line: string): readonly string[];
}
export type ParsedLine =
	| { readonly ok: true; readonly hit: EdgeHit }
	| { readonly ok: false; readonly drop: ViewDrop };
export type EdgeFreshness = EdgeCaps['freshness'];
/** All capped by `until`. */
export interface Life {
	readonly ttl: number;
	readonly swr: number;
	readonly sie: number;
}
interface GrantBase {
	readonly resource: Resource;
	/** Epoch ms, Infinity when no changesAt. */
	readonly until: number;
	/** Edge tags, already within this target's budget (§12.3). */
	readonly tags: readonly string[];
	/** A node answer. */
	readonly node: boolean;
	/** The leaf has edge holes (Akamai's dca=esi). */
	readonly esi: boolean;
}
/** One kind of lifetime per target, chosen by its `caps.freshness`: a reader that ages from `read`
 *  gets the leaf's absolute `life` and `read`; a cache that ages from its own put gets what
 *  remains. */
export type EdgeGrant<F extends EdgeFreshness = EdgeFreshness> = GrantBase &
	(F extends 'function'
		? { readonly aging: 'read'; readonly life: Life; readonly read: number }
		: { readonly aging: 'put'; readonly life: Life });
export type KvOp = { readonly put: string; readonly value: string } | { readonly delete: string };
export type EdgeCheck =
	| {
			readonly ok: true;
			readonly detail?: 'checklist';
			readonly derived?: { readonly maxFillMs?: number };
			/** The client certificates the CDN presents, as its configuration names them: each
			 *  one's pin and expiry (epoch ms). Absent when the target reads none (Akamai). */
			readonly certs?: readonly { readonly pin: string; readonly notAfter: number }[];
	  }
	| { readonly ok: false; readonly code: string; readonly detail: string };
export interface EdgeTarget<F extends EdgeFreshness = EdgeFreshness> {
	readonly name: string;
	readonly caps: EdgeCaps & { readonly freshness: F };
	/** The response headers this CDN stores by, for one granted answer. Never `cache-control`:
	 *  core's verdict is its only writer. */
	grant(g: EdgeGrant<F>): Record<string, string>;
	/** Purge every object with any of these tags (postrender batches and paces, §12.4), or a path
	 *  prefix where `caps.prefixPurge`. */
	purge(
		sel: { readonly tags: readonly string[] } | { readonly prefix: string; readonly host: string }
	): Promise<void>;
	/** Reads the CDN's own configuration: the edge proof, the paths that reach origin, log sampling
	 *  and fields (§10.3). Grants to this target wait for `ok`. It may also return derived caps
	 *  (CloudFront's `maxFillMs`). */
	check?(proof: EdgeProof): Promise<EdgeCheck>;
	/** KV edges: one batch, under the lease postrender holds (§9.6). The target handles its own
	 *  ETag and 409 retry inside the call. */
	publish?(ops: readonly KvOp[]): Promise<void>;
	/** KV edges: list keys by prefix, for the build sweep. */
	list?(prefix: string): AsyncIterable<string>;
}

/** `settledMs(edge, backend) = maxFillMs + lagMs` (§12.4, P19): after it, no refill that read the
 *  old leaf before an evict (or from a replica still lagging) can still be stored. */
export function settled_ms(edge: EdgeTarget, backend: { readonly caps: BackendCaps }): number {
	return edge.caps.maxFillMs + backend.caps.lagMs;
}

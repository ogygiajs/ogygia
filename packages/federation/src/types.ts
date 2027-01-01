import type { RegionValue } from '@ogygia/core';
import type { Router } from '@ogygia/router';
import type { VaryRef } from './carry.ts';
import type { Claims, FragmentDocument, WidgetDocument } from './wire.ts';
import type { PeerHandle } from './peer.ts';

/** One peer — an app this app talks to, in either direction. */
export interface PeerConfig {
	/** Origin(s). Extra entries are same-build REPLICAS tried in order for READS (a retried
	 *  mutation risks a double write — POSTs stay on the first). */
	origin: string | string[];
	/** The peer's ML-DSA-65 PUBLIC key(s), base64 SPKI DER — verifies calls and thaw notices FROM
	 *  it. A list = rotation overlap. Omit for a peer this app only CALLS (never hears from). */
	key?: string | string[];
	/** Max ms per UNCACHED hop; a miss becomes a boundary card, never a hung shell. Default 5000. */
	timeout?: number;
	/** Keep this peer's documents for `ttl` ms: once per value vector of the varies the fragment
	 *  read, recomputed by this app's owners (a fragment that read one this app did not carry is
	 *  not kept). Entries carry the fragment's source tags, so a thaw notice evicts exactly the
	 *  stale ones. Off when omitted. */
	cache?: { ttl: number };
	/** The varies this app carries to the peer: each one's value is signed into the hop, and the
	 *  peer's owners recompute it from there. A flags member, or a vary's name; list the peer's own
	 *  `federate({ vary })`. */
	vary?: readonly VaryRef[];
	/** The audience signed into hops TO this peer (must equal what it verifies as its own).
	 *  Defaults to the origin's host — set both ends only when a proxy rewrites Host. */
	audience?: string;
	/** Server-Timing label (default: the peer's name). */
	label?: string;
}

/** What a catalog widget receives alongside the caller-chosen props. */
export interface WidgetInfo {
	/** Signature-bound visitor claims (undefined when anonymous). AUTHORIZE against THESE —
	 *  props are caller-chosen, claims are not. */
	user?: Claims;
	request: Request;
	url: URL;
}

/** A widget: props in, an awaitable `{ html }` out — `region(Comp, props)` IS that shape. */
export type Widget = (
	props: Record<string, string>,
	info: WidgetInfo
) => PromiseLike<{ readonly html?: string | null }> | { readonly html?: string | null };

export type WidgetDef = Widget | { props: readonly string[]; make: Widget };

export interface FederateConfig<P extends Record<string, PeerConfig> = Record<string, PeerConfig>> {
	/** This app's name — the tag prefix peers file its fragments under (`r:<name>:…`). */
	name: string;
	/** This app's ML-DSA-65 PRIVATE key (base64 PKCS8 DER; `mintKeys(name)` from `@ogygia/federation/tools`). Signs every
	 *  outbound hop and thaw notice. Omit for an app that only ANSWERS (never calls). */
	key?: string;
	/** Everyone this app talks to, in either direction. */
	peers?: P;
	/** The varies this app's exposed pages read under a hop, which a shell carries to it (its
	 *  `peers: { <this app>: { vary } }` lists the same). Listed in the unsigned `__catalog`
	 *  manifest, so CI can diff the two sides. A flags member, or a vary's name. */
	vary?: readonly VaryRef[];
	/** Serve this route table as fragments at `/og/fragment/page` (the MFE side). */
	expose?: Router;
	/** The mount base the exposed table renders under (`routes(table, { base })`). */
	base?: string;
	/** Named widget catalog served at `/og/fragment/<name>`; `__catalog` = the unsigned manifest. */
	widgets?: Record<string, WidgetDef>;
	/** The audience(s) THIS app verifies inbound calls against: the host peers sign their calls to
	 *  it for. Defaults to the host of the `ORIGIN` environment variable; with neither, every signed
	 *  call is refused (`federation_audience_missing`). Never taken from the request. */
	audience?: string | string[];
	/** Clock skew / replay window for inbound signatures (ms, default 120 000). */
	skewMs?: number;
	/** Acknowledge an intentionally OPEN endpoint (mTLS / mesh): serve `expose`/`widgets` with no
	 *  peer keys configured. Without it, exposing with nobody allowed to call is a config error. */
	open?: boolean;
	/** Cap on a forwarded fragment body (bytes, default 1 MiB). */
	maxBodyBytes?: number;
	/** Deploy detection: `'auto'` (default) broadcasts a thaw-all to peers on boot with a new
	 *  build id; `'manual'` leaves it to the app (its page store's `evict({ prefix: '/' })`). */
	deploy?: 'auto' | 'manual';
}

/** The dials a remote region takes — the region dials, with the same meanings. */
export interface RemoteDials {
	/** `'static'` (default): one buffered signed hop during THIS render, HTML baked. `'deferred'`:
	 *  a hole — the browser fetches it from the SHELL's handle (signed capability), which forwards
	 *  to the peer with the visitor's claims derived at hole time. */
	render?: 'static' | 'deferred';
}

/** A peer handle — what `federate()` returns per peer. */
export interface Peer {
	readonly name: string;
	readonly origin: string;
	readonly label: string;
	/** A remote ROUTE of this peer's exposed table as a region value. Static: awaits the hop and
	 *  bakes; deferred: a signed hole. */
	page(path: string, dials?: RemoteDials & { search?: string }): Promise<RegionValue>;
	/** A named widget of this peer's catalog as a region value. */
	widget(name: string, props?: Record<string, string>, dials?: RemoteDials): Promise<RegionValue>;
	/** The varies this app carries to the peer. */
	readonly vary: readonly string[];
	/** Transport (used by `mount()`): the page DOCUMENT for a path, for the shell's `request`. */
	doc(
		request: Request | undefined,
		path: string,
		search: string,
		traceparent?: string
	): Promise<FragmentDocument>;
	/** Transport: a mutation document — bypasses and evicts the cache. */
	postDoc(
		request: Request | undefined,
		path: string,
		search: string,
		body: ArrayBuffer,
		content_type: string,
		traceparent?: string
	): Promise<FragmentDocument>;
	/** Transport: a raw widget document. */
	widgetDoc(
		request: Request | undefined,
		name: string,
		props?: Record<string, string>,
		traceparent?: string
	): Promise<WidgetDocument>;
	/** Thaw: evict kept documents carrying any of these tags (`'all'`: every one of this peer). */
	drop(tags: ReadonlySet<string> | 'all'): Promise<void>;
}

/** The registered federation — what `federate()` builds and the handle reads back. */
export interface Federation {
	readonly name: string;
	readonly key: string | undefined;
	/** The handles (the transport the handle forwards a hole through), with each peer's keys. */
	readonly peers: ReadonlyMap<string, PeerHandle & { readonly keys: readonly string[] }>;
	/** Every peer's origins (replicas included): where its islands' code loads from on this app's
	 *  pages (core's `codeOrigins` hook). */
	readonly code_origins: readonly string[];
	/** The varies this app's exposed pages read under a hop. */
	readonly vary: readonly string[];
	readonly expose: Router | undefined;
	readonly base: string;
	readonly widgets: ReadonlyMap<string, { make: Widget; props?: readonly string[] }>;
	readonly audience: string | string[] | undefined;
	readonly skew_ms: number;
	readonly open: boolean;
	readonly max_body: number;
	readonly deploy: 'auto' | 'manual';
}

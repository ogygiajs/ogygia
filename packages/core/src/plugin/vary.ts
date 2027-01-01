/**
 * THE REQUEST MODEL'S TYPES (internal plugin API): a vary's owner and what it gives core (its
 * carriers, the state it persists), and the vary store's: what a cache that keeps renders per vary values
 * gives core (its backend) and gets from it (a store: `get`, `walk`, `evict`, and the ticket a miss
 * renders under). Core's own code is `server/vary-store.ts`; the region render cache, the page store
 * and the peer-doc cache are its instances.
 *
 * Times are epoch milliseconds, and so is every entry's `ttl`; only `MetaStore.put`'s `ttl` is in
 * seconds, as a lease's is.
 *
 * @packageDocumentation
 */
import type { Scope, Stale } from '@ogygia/machine';
import type { ServerApp } from './index.ts';

export type { Stale };

/** A vary's owner: the whole authority for its family of varies (one per prefix, given to
 *  `ogygia.handle({ vary: { owners } })` through its plugin's `ownerHandle`). A vary store asks it
 *  for a vary's value and when that value may change on its own; the answer path asks it for the
 *  state it persists; a view tells it which of its varies were read. */
export interface VaryOwner {
	/** 'flag@main:', 'cookie:', 'header:', 'visitor:' … the varies it owns start with it. Two
	 *  owners claiming overlapping prefixes, or one cookie in two owners' `cookies`, are refused
	 *  with `vary_owner_twice` when the handle is made. */
	readonly prefix: string;
	/** Cookies this owner reads only unobserved: its state and carriers. Never a credential to a
	 *  store; an app `cookies.get` of one is still an observed per-visitor read. Trailing `*` =
	 *  prefix. */
	readonly cookies?: readonly string[];
	/** The vary's value for `request`, before any render. undefined: cannot know (the lookup is a
	 *  miss, the render is per-visitor for it). Absent: the owner's varies are never keyed. */
	recompute?(request: Request, name: string): string | undefined | Promise<string | undefined>;
	/** What carries the vary, whatever its value: how a shared cache derives this vary's value
	 *  alone from the request (`edge`), and whether it crosses a federation hop (`hop`). A carrier
	 *  is given only for a vary its owner can recompute. */
	carrier?(name: string): Carrier | undefined;
	/** The next instant (epoch ms) at which `recompute(name)` may stop returning `value` without any
	 *  input changing: a scheduled start or end. The verdict and every vary store cap their
	 *  lifetimes at it. */
	changesAt?(name: string, value: string): number | undefined;
	/** Request inputs under which `recompute(name)` returns `value`, for a refresh or a warm request
	 *  the page store makes itself; `undefined` = not producible. Never sent to a browser.
	 *  `recompute` under the request inputs `inputs(name, value)` gives `value` back. */
	inputs?(
		name: string,
		value: string
	):
		| {
				cookies?: Readonly<Record<string, string>>;
				headers?: Readonly<Record<string, string>>;
		  }
		| undefined;
	/** Cookies whose presence means "never answer this request from a shared cache" (QA
	 *  overrides). Listed in `og-bypass` for the edge. */
	readonly bypass?: readonly string[];
	/** The Set-Cookie lines its state needs: called once per answer, when core builds its headers,
	 *  on every answer path. */
	persist?(request: Request): readonly PersistLine[];
	/** Response headers this owner adds: called once per answer, right after `persist`, on every
	 *  answer path, with the varies of this owner the answer read (empty when it read none). Each is
	 *  appended after the verdict, so a list field such as `Server-Timing` joins the answer's own. A
	 *  header core writes (`cache-control`, `set-cookie`, `vary`, the RFC 9213 fields,
	 *  `surrogate-control`, `og-vary`, `og-bypass`, a grant's) is refused and said. */
	headers?(
		request: Request,
		varies: ReadonlyMap<string, string | null>
	): Readonly<Record<string, string>> | undefined;
	/** The answer was a view: the varies of this owner it read, with values. */
	viewed?(view: View, varies: ReadonlyMap<string, string | null>): void;
	/** Once, when the handle that lists this owner is first used: the plugin app and a scope that
	 *  lives as long as the handle (closed on a dev reload, when the handle is made again). */
	wire?(app: ServerApp<unknown>, owner: Scope): void;
}

/** What carries a vary, whatever its value: edge sources, or `same`, never both. `hop`: the value
 *  travels signed in a federation hop's claims, and the peer's owner recomputes it. */
export type Carrier =
	| {
			readonly hop?: true;
			/** Ways a shared cache derives the vary's value from the request alone, tried in order;
			 *  the first that yields a value wins. Each edge source yields that vary's value alone. */
			readonly edge?: readonly EdgeSource[];
			readonly same?: undefined;
	  }
	| {
			readonly hop?: true;
			/** A carrier `same` says the vary's value is the same for every request at one time. Its
			 *  owner reads nothing of the request to work it out, so the verdict counts it neither
			 *  keyed nor per-visitor; a vary store still keys and tags what read it, and its
			 *  `changesAt` still caps every lifetime. */
			readonly same: true;
			readonly edge?: undefined;
	  };

/** One way a shared cache derives a vary's value from the request alone. */
export type EdgeSource =
	| {
			/** The whole cookie value. */
			readonly cookie: string;
	  }
	| {
			/** The whole header value. */
			readonly header: string;
	  }
	| {
			/** One entry of a stored cookie, only at this revision. */
			readonly entry: string;
			readonly cookie: string;
			readonly revision: number;
	  }
	| {
			/** A self-contained program run by an interpreter the edge entry registers by `kind`.
			 *  ≤ 512 bytes serialized. */
			readonly pure: { readonly kind: string } & Readonly<Record<string, unknown>>;
			/** The identity cookie it hashes; `mint`: the edge mints it when absent, by the app's
			 *  `VidMint` (`m` in `og-vary` is its `days`). */
			readonly key: { readonly cookie: string; readonly mint?: { readonly days: number } };
	  };

/** One Set-Cookie line an owner's state needs at the answer. */
export interface PersistLine {
	name: string;
	/** `''` with `maxAge` 0 deletes. */
	value: string;
	maxAge: number;
	httpOnly: boolean;
	sameSite: 'lax' | 'strict' | 'none';
	/** Default `/`. */
	path?: string;
	/** Why this line was written (`first_visit_record`, `stamp_rewrite`, `cleanup`, `mint`): core
	 *  reports it in `facts.persisted`. */
	why: string;
}

/** An answer that was a view, as core hands it to an owner's `viewed`. */
export interface View {
	readonly kind: 'document' | 'answer' | 'hole' | 'fragment';
	readonly prefetch: boolean;
	readonly status: number;
	readonly path: string;
	/** `'edge'`: an edge hit from a CDN log. */
	readonly served: 'render' | 'store' | 'edge';
	/** The browser runtime's view id (`x-ogygia-view`) on fetches it made, when views are on; an
	 *  edge hit's record id. */
	readonly id?: string;
	readonly at: number;
	/** The request the view is of: the one origin answered, or for an edge hit a synthetic GET of its
	 *  path carrying the logged cookies and user-agent, whose chain id (`requestOrigin().id`) is the
	 *  record's id and whose browser id is the logged `og-vid`. An owner finds its chain's decisions
	 *  by it. */
	readonly request: Request;
}

/** One CDN log record of a visitor request an edge served, as the page store's receiver hands it to
 *  `app.views.ingest`. A hole record whose include served its fallback read no vary and is never an
 *  edge hit: the receiver drops it. */
export interface EdgeHit {
	readonly path: string;
	/** An include an edge assembled is its own record: kind `hole`, id `<rid>.i<n>`. */
	readonly kind: 'page' | 'hole';
	/** The request's `x-ogygia-purpose` and `Sec-Purpose`, from the edge function's own record. */
	readonly purpose: string | null;
	readonly secPurpose: string | null;
	readonly status: number;
	/** The key the edge stored under, when the CDN can log it. */
	readonly ogKey?: string;
	/** `hit`: the cache answered and origin was not asked; `stale`: a stale copy answered;
	 *  `origin`: origin rendered or validated this request, and counted it. */
	readonly cache: 'hit' | 'stale' | 'origin';
	/** `og-a` was dropped to fit the record's cap (`t=1`). */
	readonly truncated?: boolean;
	readonly cookies: { readonly 'og-vid'?: string; readonly 'og-a'?: string };
	readonly userAgent: string;
	/** The hit's time, from the log, not the arrival time. */
	readonly at: number;
	/** The id the edge sent as `og-rid` (`<rid>.i<n>` for an include), or the CDN log's own. */
	readonly id: string;
	/** The host the request named, when the log carries it: the page store's walk is per host. */
	readonly host?: string;
}

/** Core's view ingest, on the plugin app. */
export interface ViewsIngest {
	/** Edge hits from a CDN log. Each record is recomputed, never trusted; returns how many
	 *  exposures it produced. `lost`: records the receiver knows its CDN dropped. No request reaches
	 *  it: edge hits come only from the CDN's logs. */
	ingest(records: readonly EdgeHit[], o?: { lost?: number }): Promise<number>;
}

/** Every open store. */
export interface VaryStores {
	/** One per cache: the page store, the region render cache, the peer-doc cache.
	 *  `evicted`: called by every evict of this store, whoever started it (the app, `varyChanged`, or
	 *  `settle`'s own re-evict), after the backend evict, with the selector and the resources it
	 *  reached. `evict` awaits it, and it resolves once the fan-out is queued, never once it is sent.
	 *  A rejection is said (`vary_evicted_failed`) and undoes nothing: the origin evict stands and
	 *  `evict` still returns its resources. */
	open<E>(o: {
		name: string;
		backend: VaryBackend<E>;
		ttl: (e: E) => number;
		evicted?: (sel: EvictSel, resources: readonly Resource[]) => Promise<void>;
	}): VaryStore<E>;
	/** Every open store, by its tag index: a kill switch reaches the region render cache and the
	 *  peer-doc cache as well as the page store. */
	evict(
		sel: { tags: readonly string[] } | { varies: readonly string[] }
	): Promise<readonly Resource[]>;
}

export interface VaryStore<E> {
	/** Walk resource's varies for request (recomputing through owners), then hit, join or open.
	 *  STALE once `signal` aborts while it waits (the cap, a join): the visitor left. */
	get(resource: Resource, request: Request, signal: AbortSignal): Promise<Got<E> | Stale>;
	/** The same walk as `get`, read-only: the varies and values down to the deepest node that
	 *  exists, opening no flight and writing nothing; null when the resource has no node. */
	walk(
		resource: Resource,
		request: Request
	): Promise<{ readonly names: readonly string[]; get(name: string): string | undefined } | null>;
	/** The entry at `walk` as it is now (a node or a leaf this build and host may use), read-only:
	 *  no recompute, no flight, no write; null when there is none. An edge's node read and
	 *  `explain` ask here. */
	read(resource: Resource, walk: Walk): Promise<VaryEntry<E> | null>;
	evict(sel: EvictSel): Promise<readonly Resource[]>;
}

/** Handed to `evicted` exactly as `evict` was given it (one object, never rebuilt). `inbound` is
 *  the page store's own mark on an evict that a received thaw started, so its hook does not send
 *  the thaw back out; core never reads or sets it. */
export type EvictSel =
	| { resource: Resource }
	| { prefix: string }
	| { tags: readonly string[]; inbound?: true }
	| { varies: readonly string[] };

/** No `build`: a resource is the same across builds (an evict reaches every build's leaves);
 *  entries carry their build, and `valid` checks it. `hole`: an edge-stitched hole, walked like a
 *  page. */
export type Resource = {
	kind: 'page' | 'hole' | 'region' | 'peer' | 'remote';
	id: string;
	host: string;
};

export type Got<E> =
	| {
			/** A stored leaf of the request's own values. */
			hit: E;
			walk: Walk;
	  }
	| {
			/** This request renders; it settles the ticket. */
			open: Ticket<E>;
			walk: Walk;
	  }
	| {
			/** Render without a flight: a final miss or a released joiner may still write (a ticket);
			 *  null when the opener's render was not storable. */
			alone: Ticket<E> | null;
			walk: Walk;
	  };

export interface Ticket<E> {
	/** Writes the nodes and the leaf, then (after the puts resolve) records them as the flight's
	 *  answer, which the ticket's one end gives. Writes nothing when an evict reached its resource
	 *  since the ticket was made (the fence). The render before it is the request's; the commit is
	 *  the store's, and reaches the backend only through a guard that refuses once its task has
	 *  ended.
	 *
	 *  Called synchronously in the step that sees the render's last chunk; `entry` may be a
	 *  promise (an etag still being hashed), awaited inside the commit. On a ticket that has ended
	 *  it writes nothing and says `vary_settle_after_end`. */
	settle(
		entry: E | null | PromiseLike<E | null>,
		reads: VaryReads,
		tags: readonly string[]
	): Promise<void>;
}

/** A walk: the varies of a resource's tree in order, each with the request's value. */
export type Walk = readonly (readonly [name: string, value: string])[];

/** The read set as the store consumes it: the first per-visitor read, and every vary read in
 *  first-read order (value, or null for per-visitor). */
export interface VaryReads {
	readonly perVisitor: string | null;
	readonly varies?: ReadonlyMap<string, string | null>;
}

/** The backend: opaque keys, an index by resource id, and tags. In-memory ships in core; the page
 *  store's backends ship with `@ogygia/postrender`. */
export interface VaryBackend<E> {
	get(key: string): Promise<VaryEntry<E> | null>;
	/** `get` answered at once, by a backend in this process (in memory): the store then answers a
	 *  call in the same step it was made, as a cache in memory always has. */
	getNow?(key: string): VaryEntry<E> | null;
	readonly caps: BackendCaps;
	/** `ifOlderThan`: write only if no entry is there, or it is of another build or host, or its
	 *  `written` is below the number (an entry kept past its TTL for a stale window counts like any
	 *  other); returns whether it wrote. A leaf's `written` is the writer's time at the put, never
	 *  the render's start; its put passes `ifOlderThan: started` (the ticket's), so a render
	 *  replaces only a leaf written before it began, and of renders that began before a leaf was
	 *  written none replaces it (`Once`). Atomic iff `caps.atomicCompare`; otherwise get-then-put.
	 *
	 *  What a put's outcome says, one rule for every backend:
	 *  - `true`: written.
	 *  - `false`: not written, the backend knows it, and the key holds another writer's write:
	 *    `ifOlderThan` failed, or the key's own write rate was exceeded because a write to it just
	 *    landed. An expected race, never said.
	 *  - a rejection with `written: false` ({@link NotWritten}): not written, the backend knows it,
	 *    and it is a fault (throttled, out of memory, refused as invalid). Said; no re-evict.
	 *  - any other rejection: the outcome is unknown (a timeout, a lost connection). Said, and
	 *    re-evicted, since it may have landed. */
	put(key: string, entry: VaryEntry<E>, o: PutOptions): Promise<boolean>;
	/** Evicts by the resource-id index or by tags; returns the evicted resource ids. */
	evict(
		sel: { ids: readonly string[] } | { idPrefix: string } | { tags: readonly string[] }
	): Promise<readonly string[]>;
	/** The keys indexed under a resource id (explain, tests). Optional: a backend that cannot list
	 *  omits it. */
	keys?(id: string): AsyncIterable<string>;
	size?(): Promise<{ entries: number; bytes: number }>;
	/** Small records beside the entries (build marker, leases, evict marks): never indexed by id or
	 *  tag. */
	readonly meta: MetaStore;
}

export interface MetaStore {
	get(key: string): Promise<string | null>;
	/** `ttl` in seconds. false: `ifAbsent` and the key exists. Atomic iff the backend's
	 *  `caps.atomicCompare`; otherwise get-then-put. Never indexed by id or tag. */
	put(key: string, value: string, o: { ttl: number; ifAbsent?: boolean }): Promise<boolean>;
	/** ifValue: compare-and-delete, a fenced release (deletes only when the value is still
	 *  `ifValue`); atomic under the same cap. */
	delete(key: string, ifValue?: string): Promise<boolean>;
}

export interface BackendCaps {
	/** `'native'`: the backend also drops expired entries itself; `'on-read'`: only on read. Either
	 *  way the store checks every entry's `expires` on every read: a native TTL is only for space. */
	readonly ttl: 'native' | 'on-read';
	/** `VaryBackend.put`'s `ifOlderThan` and `MetaStore`'s `ifAbsent`/`ifValue` are atomic. */
	readonly atomicCompare: boolean;
	readonly consistency: 'strong' | 'eventual';
	/** How long a write may stay unseen by another reader: 0 for strong. */
	readonly lagMs: number;
	readonly maxValueBytes: number;
	/** Shared by processes (a write in one is seen by the others). */
	readonly shared: boolean;
	/** The longest key the backend takes. The store bounds every entry and `meta` key past it by
	 *  its SHA-256, so no key is refused for its length. */
	readonly maxKeyBytes?: number;
	/** Writes per second one key takes. The store spaces its evict marks to it. */
	readonly keyWritesPerSec?: number;
}

export type VaryEntry<E> =
	| {
			kind: 'node';
			name: string;
			build: string;
			host: string;
			written: number;
			/** `written + ttl`, the put's own cap (a `changesAt` included); valid checks now <
			 *  expires on every read, on every backend. */
			expires: number;
	  }
	| {
			kind: 'leaf';
			varies: Walk;
			value: E;
			build: string;
			host: string;
			/** The ticket's `started`, when the render read its data; every freshness age counts from
			 *  it. */
			read: number;
			/** The put time; only `ifOlderThan` compares it (`Once`). Named `written`, not `created`,
			 *  so nothing ages from it. */
			written: number;
			/** `written + ttl`, the put's own cap (a `changesAt` included); valid checks now <
			 *  expires on every read, on every backend. */
			expires: number;
			/** The tags the leaf was put under (its page's and its varies'), so a tag clear the
			 *  backend refused hides only the leaves it covers (#3214). Absent: a leaf written before
			 *  leaves carried their tags, which any such clear hides. */
			tags?: readonly string[];
	  };

export interface PutOptions {
	/** Milliseconds. */
	readonly ttl: number;
	readonly id: string;
	readonly tags: readonly string[];
	/** See `VaryBackend.put`. */
	readonly ifOlderThan?: number;
}

/** A put rejection whose backend knows nothing was written. */
export interface NotWritten extends Error {
	readonly written: false;
}

/**
 * FACTS — per-request shared state. A fact is filled by whoever learns it and read by whoever needs
 * it; neither side imports the other. Keyed by the `Request` (every request has its own record, made
 * on first touch, gone with the request), so a plugin's own code can reach them outside a hook too:
 * a `flags.read()` during the render holds its request.
 *
 * Plugins add their own facts by declaration merging:
 *
 *   declare module 'ogygia/plugin' { interface RequestFacts { myThing?: string } }
 *
 * One global slot, not module scope: a plugin package and core can end up as two module instances
 * of this file (src beside dist, a dual install), and a fact written through one must be read
 * through the other.
 */
import { slot as shared } from '@ogygia/machine';
import { note_vary, ReadSet, type Reads } from './reads.ts';

export interface RequestFacts {
	/** This render MAY be stored and served to others later (a plugin decided so before the render):
	 *  the holes it mints get prerender-grade capabilities, and data-source receipts are kept. */
	storable: boolean;
	/** What this request's render read that is not the same for every visitor (a flag, a streamed
	 *  promise, a personal cookie or header): `reads.perVisitor` names the first, or is null. */
	readonly reads: Reads;
	/** The page streams load promises after the document. */
	streamed: boolean;
	/** What the render left undone, the first named (the app's pass cut short by a cancelled request,
	 *  an element it could not render; a stream the visitor left, `stream_left`, or one an error card
	 *  went out in, `stream_card`), or null when it is whole: for a streamed answer, null means it
	 *  closed whole. A cut render still goes out to its visitor, but is never kept for another. */
	cut: string | null;
	/** The response belongs to one browser (devtools switched on for it): never store or share it. */
	private: boolean;
	/** This router-fetched page is rendered in another form than the whole document: an ANSWER for
	 *  the app's own transform, or a server-delta render that skips the regions the browser holds.
	 *  A store keyed by path does not hold it. */
	answerForm: boolean;
	/** Data-source receipts (`s:<id>:<fp>`) the render filed — collected only once a plugin asks for
	 *  them by setting a list here (a storable render's reverse index, a fragment's provenance). */
	sources: string[] | null;
	/** Every flag decided for this request (name → variant): federation carries them as claims. */
	assignments: Record<string, string>;
	/** Origins island code on this page may load from, learned by the render (a peer fragment's own
	 *  runtime origin): written on the runtime's script with the plugins' (`codeOrigins`). */
	codeOrigins?: string[];
	/** The answer's status as the visitor gets it (a 200 whose etag the visitor has is a 304), set
	 *  by core as the answer leaves; null before. */
	status: number | null;
	/** How the answer's body ended: read to its end, cancelled (the visitor left), or never read (a
	 *  HEAD answer, a 304); null while it streams. */
	ended: 'body' | 'cancelled' | 'unread' | null;
	/** The page store's grant for shared caches, `'refused'`, or null (none: no page store, or it
	 *  had nothing to say). A plugin puts it here and never writes `cache-control`: core's verdict
	 *  writes it. */
	grant: Grant | 'refused' | null;
	/** The `cache-control` the app set, recorded before any plugin's `response` stage (null: none);
	 *  undefined on an answer Kit did not render (core reads the answer's own then); `'kit_default'`
	 *  on a remote call's answer, whose `private, no-store` is Kit's stamp, not the app's word. */
	appCacheControl?: string | null;
	/** What the edge that forwarded this request keyed it on (its `og-key`), honoured only when
	 *  `edgeProof` holds; null otherwise. Set by the page store. */
	edge: EdgeKey | null;
	/** The page store has an edge in front: `og-vary` and `og-bypass` are sent. */
	edgeTarget: boolean;
	/** The edge-to-origin connection presented a pinned client certificate (mTLS): the one
	 *  condition under which `edge` is a proof and the edge's request id an exposure id. */
	edgeProof: boolean;
	/** The state lines core wrote at the answer, each with its owner and why: a page store's trace
	 *  says why an answer was personal. Set before the `done` stage; read-only for plugins. */
	persisted: readonly { owner: string; name: string; why: string }[];
}

/** A page store's grant: the shared lifetime it allows (seconds, what remains of the stored copy),
 *  the response headers its edges store by (never `cache-control`), and the edge tags it filed. */
export interface Grant {
	readonly sMaxage: number;
	/** Seconds a stale copy may be served while one refresh replaces it. */
	readonly swr?: number;
	/** Seconds a stale copy may be served while renders fail. */
	readonly sie?: number;
	/** Epoch ms past which no copy may be served (the earliest `changesAt`); Infinity for none. */
	readonly until?: number;
	/** Epoch ms the stored copy read its data: every tier ages from it. */
	readonly read?: number;
	readonly headers: Readonly<Record<string, string>>;
	readonly tags: readonly string[];
	/** Optional tags that did not fit an edge's budget: `sMaxage` is already capped at `cutTtl`. */
	readonly tagsCut?: readonly string[];
	/** Every edge in front reads its lifetime from a header of its own in `headers` (no other cache
	 *  reads it): the shared lifetime goes there alone, and `cache-control` stays private. */
	readonly targeted?: boolean;
}

/** What an edge keyed a forwarded request on (its `og-key`, parsed by the page store). */
export interface EdgeKey {
	/** The varies the edge keyed this request on, with the values it computed. */
	readonly varies: ReadonlyMap<string, string>;
	/** Per keyed vary, the hash of the edge source the edge used for it (`x` in `og-vary`). */
	readonly sources: ReadonlyMap<string, string>;
	/** The resource the edge keyed (the path and its listed query, canonical). */
	readonly resource: string;
}

interface FactsSlot {
	by_request: WeakMap<Request, RequestFacts>;
	/** core (hooks.ts): the Request of the code running now, through Kit's request store */
	current: (() => Request | undefined) | null;
}
const slot = shared<FactsSlot>({
	name: 'ogygia.facts',
	version: 3,
	make: () => ({ by_request: new WeakMap(), current: null })
});

const NO_LINES: RequestFacts['persisted'] = Object.freeze([]);

/** This request's facts (made on first touch). */
export function facts_of(request: Request): RequestFacts {
	let facts = slot.by_request.get(request);
	if (!facts)
		slot.by_request.set(
			request,
			(facts = {
				storable: false,
				reads: new ReadSet(),
				streamed: false,
				cut: null,
				private: false,
				answerForm: false,
				sources: null,
				assignments: {},
				status: null,
				ended: null,
				grant: null,
				edge: null,
				edgeTarget: false,
				edgeProof: false,
				persisted: NO_LINES
			})
		);
	return facts;
}

/** Core only (hooks.ts): how the running code's Request is found. */
export function set_current_request(fn: (() => Request | undefined) | null): void {
	slot.current = fn;
}

/** The Request the running code belongs to, or undefined outside one (the client, a test). */
export function current_request(): Request | undefined {
	try {
		return slot.current?.();
		// oxlint-disable-next-line ogygia/no-silent-failures -- outside a request, as said above
	} catch {
		return undefined;
	}
}

/** The facts of the request the running code belongs to, or null outside one (the client, a test). */
export function current_facts(): RequestFacts | null {
	const request = current_request();
	return request ? facts_of(request) : null;
}

/** A per-visitor read by `request`'s code (the first reason names it): into the read set of the
 *  work running now, and the request's. */
export function note_per_visitor(request: Request, reason: string): void {
	note_vary(facts_of(request).reads, reason);
}

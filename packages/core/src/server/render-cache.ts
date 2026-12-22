import { noop, STALE } from '@ogygia/machine';
import { UNNAMED_FACTS, type Reads } from '../plugin/reads.ts';
import type { Resource, Ticket, VaryReads } from '../plugin/vary.ts';
import { KitRequestStore } from './kit-request-store.ts';
import { trace_reads } from './read-trace.ts';
import { vary_key } from './vary-key.ts';
import { memory_backend } from './vary-memory.ts';
import { ticket_answer, vary_stores, type CoreVaryStore } from './vary-store.ts';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 500;
const ENTRY_SHARE = Math.floor(MAX_BYTES / MAX_ENTRIES);

/** What a region render is made from: the region, its props, the visitor's session seal, (when
 *  its tree reads `page.data`) the page it renders for and the tag of the page facts it renders
 *  from, and whether it renders inside an island (a hole that wakes, #906: its regions take another
 *  branch). */
export type RenderKey = {
	id: string;
	payload: string;
	session: string;
	page: string | null;
	facts: string | null;
	nested: boolean;
};

/** What `reads` holds that `key` does not cover: a per-visitor read in an anonymous render (a session
 *  in the key names the visitor, so the render is that visitor's alone), `page.data` in a render
 *  keyed without its page, or looked-up page facts the key does not name (they were made with the
 *  visitor's inputs: only a visitor whose facts are the same may share the render). */
export function unkeyed_read(reads: Reads, key: RenderKey): string | null {
	if (reads.perVisitor !== null && key.session === '') return reads.perVisitor;
	if (reads.pageData && key.page === null) return 'page.data';
	const facts = reads.pageFacts;
	if (
		facts !== null &&
		(key.facts === null || key.facts === UNNAMED_FACTS || facts.tag !== key.facts)
	)
		return 'page.data (looked-up facts its key does not name)';
	return null;
}

/** What the store keeps of a region render: its HTML, and the ttl (s) of the call that rendered it. */
export type RegionRender = { readonly html: string; readonly ttl: number };

/** An entry's weight against `MAX_BYTES`: its HTML, and never less than its share. */
const weigh = (html: string): number => Math.max(html.length, ENTRY_SHARE);

/** A region render cache over `stores`: its `regions` store, in memory, bounded by `MAX_BYTES` of
 *  HTML (least recently used first out), each render kept for its call's `ttl`. */
export function region_cache(stores: Pick<ReturnType<typeof vary_stores>, 'open'>): RegionCache {
	const backend = memory_backend<RegionRender>({
		max: MAX_BYTES,
		weigh: (e) => (e.kind === 'leaf' ? weigh(e.value.html) : ENTRY_SHARE)
	});
	const store = stores.open<RegionRender>({
		name: 'regions',
		backend,
		ttl: (e: RegionRender) => e.ttl * 1000,
		readAt: 'settle'
	});
	return new RegionCache(store, backend);
}

/** A region render's resource: the render key's fields, each whole. */
function resource_of(key: RenderKey): Resource {
	const id = JSON.stringify([key.id, key.payload, key.session, key.page, key.facts, key.nested]);
	return { kind: 'region', id, host: '' };
}

/** The request a region renders for (its varies' owners recompute from it). */
function request_of(): Request {
	const event = KitRequestStore.event() as { request?: unknown } | null;
	return event?.request instanceof Request ? event.request : NO_REQUEST;
}
/** Outside a request (a test, a bench): no owner is asked of it, as no region store of this
 *  process has one then. */
const NO_REQUEST = new Request('http://region.invalid/');

/** The keyed varies a render's read set holds, when it holds them. */
const varies_of = (reads: Reads): VaryReads['varies'] => (reads as Partial<VaryReads>).varies;

export class RegionCache {
	readonly store: CoreVaryStore<RegionRender>;
	readonly #backend: ReturnType<typeof memory_backend<RegionRender>>;

	constructor(
		store: CoreVaryStore<RegionRender>,
		backend: ReturnType<typeof memory_backend<RegionRender>>
	) {
		this.store = store;
		this.#backend = backend;
	}

	/** The HTML kept for `key` now (a render that read no keyed vary), or null. */
	get(key: RenderKey): string | null {
		const e = this.#backend.peek(vary_key(resource_of(key), []));
		// oxlint-disable-next-line ogygia/ports -- the store's own clock: its entries' `expires` are on it
		return e?.kind === 'leaf' && Date.now() < e.expires ? e.value.html : null;
	}

	/** Drops everything, the renders in progress too: what they render is not kept, and the calls
	 *  waiting on them render afresh. */
	clear(): void {
		// (its steps up to the backend run now; an evict rejects only when its mark's write failed,
		// and a store in memory writes no mark)
		// oxlint-disable-next-line ogygia/no-silent-failures -- an unshared store's evict never rejects: it writes no mark
		this.store.evict({ prefix: '' }).then(noop, noop);
	}

	/** {@link cached_render}, over this cache. */
	async render(
		render_body: (signal?: AbortSignal) => string | null | Promise<string | null>,
		cache: { key: RenderKey; ttl: number } | undefined,
		report?: (outcome: 'hit' | 'miss' | 'none') => void,
		signal?: AbortSignal
	): Promise<string | null> {
		if (cache === undefined || cache.ttl <= 0) return render_alone(render_body, signal, report);
		const { key, ttl } = cache;
		// the render of the call that opens the flight: answered to every call it is the same for
		const run = (t: Ticket<RegionRender>, render_signal: AbortSignal): void => {
			const work = (async () => {
				const { reads, value } = trace_reads(() => render_body(render_signal));
				const html = await value;
				const answer = html === null ? null : { html, ttl };
				if (!ticket_answer(t, { value: answer })) return;
				// (a render too heavy to keep is answered and not kept)
				const kept = answer !== null && weigh(answer.html) <= MAX_BYTES ? answer : null;
				const unkeyed = unkeyed_read(reads, key);
				await t.settle(kept, { perVisitor: unkeyed, varies: varies_of(reads) }, []);
			})();
			// a failure is the render's answer: every call it answers rejects with it
			work.then(noop, (error: unknown) => ticket_answer(t, { error }));
		};
		const leave = signal ?? new AbortController().signal;
		const request = request_of();
		for (;;) {
			let got: Awaited<ReturnType<CoreVaryStore<RegionRender>['share']>>;
			try {
				got = await this.store.share(resource_of(key), request, leave, run);
			} catch (error) {
				report?.('none');
				throw error;
			}
			if (got === STALE) {
				if (leave.aborted) throw leave.reason;
				continue;
			}
			if ('hit' in got) {
				report?.('hit');
				return got.hit.html;
			}
			// another visitor's render (it read what the key does not cover, a flag say): this call
			// renders its own, kept by nobody
			if ('alone' in got) return render_alone(render_body, signal, report);
			if (got.own) report?.(got.kept ? 'miss' : 'none');
			else report?.(got.shared === null ? 'none' : 'hit');
			return got.shared?.html ?? null;
		}
	}
}

const regions = region_cache(vary_stores({ owner: () => undefined, build: () => '' }));

/** Cache key for a region render — id + props payload + session seal (+ the page and the tag of its
 *  looked-up facts, for a tree that reads `page.data`). `exp`/`sig` (which rotate per mint) and `ttl`
 *  (a cache-window declaration, not a render input) are DELIBERATELY excluded so two renders of the
 *  same region+props+user hit; session is INCLUDED so users never cross. Each part is its own key
 *  field, so two calls whose parts differ never share an entry, whatever the parts hold. */
export function render_cache_key(
	id: string,
	payload: string,
	session: string,
	page: string | null = null,
	nested = false,
	facts: string | null = null
): RenderKey {
	return { id, payload, session, page, facts, nested };
}

/** Test/ops hook: the HTML kept for `key` now, or null. */
export function render_cache_get(key: RenderKey): string | null {
	return regions.get(key);
}

/** Test/ops hook: drop everything, the flights in progress too (what they render is not kept, and
 *  the calls waiting on them render afresh). */
export function render_cache_clear(): void {
	regions.clear();
}

async function render_alone(
	render_body: (signal?: AbortSignal) => string | null | Promise<string | null>,
	signal: AbortSignal | undefined,
	report: ((outcome: 'none') => void) | undefined
): Promise<string | null> {
	try {
		return await trace_reads(() => render_body(signal)).value;
	} finally {
		report?.('none');
	}
}

/**
 * THE shared cache-fronted render (G2) — the ONE seam both the deferred-region endpoint
 * (#render_component) and the inline-island page render (Region.svelte) call. A hit returns the
 * memo; a miss renders via `render_body(signal)` (the caller supplies it — the endpoint wraps its
 * render in a concurrency gate + timeout, the inline path renders directly), then caches for `ttl`
 * seconds. `cache` is `undefined` or `ttl <= 0` for a dynamic hole: every call renders, nothing is
 * shared or kept.
 *
 * The key holds the visitor's session seal, so a render is never served to another visitor. The
 * renders are kept in the vary store's `regions` store (server/vary-store.ts): a render that read
 * no vary is one entry, kept for `ttl` seconds from its landing; one that read a keyed vary is kept
 * once per value of the varies it read, and served only to a call with those values. The cache is
 * bounded: 64 MB of HTML and 500 entries (each weighs at least its share of the bytes), least
 * recently used first out. A null render is shared while it flies and never kept.
 *
 * One render per key in flight (#244): a call for a key that is rendering joins that render. A
 * render that fails fails every call that joined it, and is not kept. Each call joins with its own
 * `signal`: a call whose request leaves (#245) leaves the render, which goes on for the calls still
 * waiting on it and stops only once every one has left; the render is handed the flight's signal.
 * A {@link render_cache_clear} while a call waits makes it render again (or join the call that got
 * there first).
 *
 * Every render runs in a read set of its own, a kept one or not: what it reads and what its islands
 * ask of its page are its own, not those of another render in the same request (a batch).
 *
 * @param report told what happened: `hit` (served without rendering: the memo, or the render in
 *   flight it joined), `miss` (rendered and stored), `none` (not cached: a dynamic hole, a render
 *   too heavy to keep, a null render, a render that failed, or a copy rendered because the joined
 *   render read what the key does not cover).
 * @param signal aborts when this call's request has gone: it leaves the render, and gives up with
 *   the signal's reason.
 */
export function cached_render(
	render_body: (signal?: AbortSignal) => string | null | Promise<string | null>,
	cache: { key: RenderKey; ttl: number } | undefined,
	report?: (outcome: 'hit' | 'miss' | 'none') => void,
	signal?: AbortSignal
): Promise<string | null> {
	return regions.render(render_body, cache, report, signal);
}

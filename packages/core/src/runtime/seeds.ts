import { parse_sidecar_text, parse_wire_text } from './wire-format.ts';
import { page_state, set_page, reset_page, type PageSnapshot } from '../shims/page-store.svelte.ts';
import { kit_bridge } from '../shims/kit-bridge.ts';
import { install_page_defer, page_defer_revivers } from './page-defer.ts';
import { transport_decoders } from './app-transport.ts';
import { capture_region_ids } from './region-ids.ts';
import { kit_page_thread } from './kit-page-thread.svelte.ts';
import { boot_link } from './lazy-link.ts';
import { remote_seeds, remote_seeds_on } from 'ogygia:boot/remote-seeds';
import {
	L_ROUTER,
	L_RUNTIME_SESSION,
	L_SERVER_CHANNEL,
	L_WITH_DEVALUE
} from './boot-link-index.ts';
import { warn } from '../messages/lazy.ts';
import { failed_download } from './import-again.ts';
import { page_value_reviver, page_value_unread } from '../class-downloads.ts';
import { REF_WIRE_KEY } from '../ref-key.ts';
import { PAGE_SEED_SELECTOR } from '../page-seed-selector.ts';
import { OGYGIA_PAGE_UNSHIPPED } from '../wire-markup.ts';

const session = () => boot_link()[L_RUNTIME_SESSION];
const server_channel = (doc: Document, selector: string) =>
	boot_link()[L_SERVER_CHANNEL](doc, selector);

const DEVTOOLS = typeof __OGYGIA_DEVTOOLS__ !== 'undefined' ? __OGYGIA_DEVTOOLS__ : false;
const KIT_PAGES = typeof __OGYGIA_KIT_PAGES__ !== 'undefined' ? __OGYGIA_KIT_PAGES__ : true;
const no_kit_wait = (): null => null;

export { PAGE_SEED_SELECTOR };
const REMOTE_SEED_SELECTOR = 'script[type="application/ogygia-remote"]';

export { parse_sidecar_text };

/**
 * The PAGE feature (link/runtime-entry.ts, hydrate phase): what island code sees of its page — the
 * page seed behind `$app/state` / `$app/stores`, the seed references in island props, and, on a
 * Kit-hydrated document, the wait for Kit's own page (an app with pages Kit hydrates only), this:
 * the wait for as long as `signal` (the waiting region's visit) lasts, `null` once Kit applied its
 * page. Selected only when island code can reach Kit's world (the driver's island-closure walk,
 * failing open on anything it cannot follow): an app whose islands never read their page gets no
 * seed from the server and ships none of this. The hydrate core reads it
 * (`ogygia:boot/hydrate-features`).
 */
export const page_kit_thread: (signal?: AbortSignal) => Promise<unknown> | null = KIT_PAGES
	? kit_page_thread
	: no_kit_wait;

type PageSeed = Partial<Omit<PageSnapshot, 'url'> & { url: string | URL }>;

let parses = 0;
/** Test seam: how many page-seed scripts were read since boot, to a seed or to none (one per
 *  document is the law). A parse a class's failed load stopped is no read: the wake reads again. */
export function seed_parse_count(): number {
	return parses;
}

/** The page seed's revivers: the app's transport (its wired values through the page-value reviver,
 *  ../class-downloads.ts) and the streamed defers. */
function seed_revivers(): Record<string, (payload: never) => unknown> {
	const revivers = page_defer_revivers(transport_decoders);
	const wired = revivers[REF_WIRE_KEY];
	if (wired) revivers[REF_WIRE_KEY] = page_value_reviver(wired);
	return revivers;
}

/** The seed in `el`; `null` when it does not decode. A class whose module failed to load throws a
 *  `PageValueUnread` instead, and nothing keeps the seed as read: the wake tries again on its code's
 *  rule, and once it gives the class up the seed reads with its values missing (#2289). */
function parse_page_seed(el: Element): PageSeed | null {
	try {
		install_page_defer(transport_decoders);
		const raw = capture_region_ids(
			el.ownerDocument,
			() => parse_sidecar_text(el, seed_revivers()) as PageSeed
		);
		parses++;
		if (boot_link()[L_ROUTER] && !DEVTOOLS) el.textContent = '';
		watch_unshipped(raw, el.getAttribute(OGYGIA_PAGE_UNSHIPPED));
		return raw;
	} catch (e) {
		const unread = page_value_unread(e, failed_download(e) !== null);
		if (unread !== null) throw unread;
		parses++;
		if (import.meta.env.DEV) warn('page_payload_unreadable', { what: 'seed' }, e);
		return null;
	}
}

const watch_unshipped: (raw: PageSeed | null, attr: string | null) => void = $rules(
	function watch_unshipped(raw: PageSeed | null, attr: string | null): void {
		if (!raw || !attr || raw.data === null || typeof raw.data !== 'object') return;
		let left: Set<string>;
		try {
			left = new Set(JSON.parse(attr) as string[]);
			// oxlint-disable-next-line ogygia/no-silent-failures -- the attribute is ours; one that does not parse names nothing to watch
		} catch {
			return;
		}
		raw.data = new Proxy(raw.data as Record<string, unknown>, {
			get(target, key, receiver) {
				if (typeof key === 'string' && left.has(key) && !(key in target))
					(globalThis as { __og_unshipped_read?: (key: string) => void }).__og_unshipped_read?.(
						key
					);
				return Reflect.get(target, key, receiver);
			}
		});
	}
);

function apply_page_seed(raw: PageSeed | null): void {
	if (!raw) return;
	let url: URL | undefined;
	if (raw.url instanceof URL) url = raw.url;
	else if (typeof raw.url === 'string') {
		try {
			url = new URL(raw.url);
			// oxlint-disable-next-line ogygia/no-silent-failures -- the server writes `url.href`; only a hand-made seed lands here
		} catch {
			url = undefined;
		}
	}
	set_page({ ...raw, url });
}

const foreign_seeds = new WeakMap<Document, PageSeed | null>();

/**
 * The parsed seed of a document that is NOT the live one (a navigation's incoming document): parsed
 * on first ask, remembered on the document. The router asks in its preflight (off the view
 * transition's critical path); the soft-invalidate and any kept island's props absorb reuse it. The
 * router loads the classes it holds first (./wire-classes.ts `page_classes_for`), so a class whose
 * module did not load is given up before it parses, and reads as missing.
 */
export function page_seed_of(doc: Document): PageSeed | null {
	const hit = foreign_seeds.get(doc);
	if (hit !== undefined) return hit;
	const el = server_channel(doc, PAGE_SEED_SELECTOR);
	const seed = el ? parse_page_seed(el) : null;
	foreign_seeds.set(doc, seed);
	return seed;
}

/**
 * The `data` a seed reference resolves against: the live page store for the live document (seeded
 * on first ask), the once-parsed seed for a foreign one. `undefined` when the document has no seed.
 */
export function seed_data_of(doc: Document): unknown {
	if (typeof document !== 'undefined' && doc === document) {
		seed_page_once();
		return page_state.data;
	}
	return page_seed_of(doc)?.data;
}

function apply_remote_seed_text(text: string | null | undefined): void {
	if (!text) return;
	if (remote_seeds_on) remote_seeds.seed_query_responses(text);
}

/** Document-level page seed (one script from ogygiaHandle) — once per document; then any page facts
 *  an answer brought since. Every hydrate calls it, before the island reads `page`. */
export function seed_page_once(): void {
	if (!session().page_seeded) {
		if (typeof document === 'undefined') return session().mark_page_seeded();
		const el = server_channel(document, PAGE_SEED_SELECTOR);
		const seed = el ? parse_page_seed(el) : null;
		session().mark_page_seeded();
		apply_page_seed(seed);
	}
	if (session().visit.facts.length) absorb_page_facts();
}

function absorb_page_facts(): void {
	boot_link()[L_WITH_DEVALUE](
		() => merge_page_facts(),
		(error) => warn('page_payload_unreadable', { what: 'facts' }, error)
	);
}

function merge_page_facts(): void {
	const queued = session().visit.facts.splice(0);
	let merged: Record<string, unknown> | null = null;
	for (const text of queued) {
		let facts: Record<string, unknown>;
		try {
			facts = parse_wire_text(text, false, transport_decoders) as Record<string, unknown>;
		} catch (e) {
			if (import.meta.env.DEV) warn('page_payload_unreadable', { what: 'facts' }, e);
			continue;
		}
		if (!facts || typeof facts !== 'object') continue;
		merged = merged ? Object.assign(merged, facts) : { ...facts };
	}
	if (!merged) return;
	const kit = kit_bridge();
	if (kit) {
		if (import.meta.env.DEV) {
			const data = (kit.page.data ?? {}) as Record<string, unknown>;
			const older = Object.keys(merged).filter(
				(k) => data[k] !== merged![k] && JSON.stringify(data[k]) !== JSON.stringify(merged![k])
			);
			if (older.length) warn('region_newer_page_data', { keys: older.join(', ') });
		}
		return;
	}
	set_page({
		url: page_state.url,
		params: page_state.params,
		route: page_state.route,
		status: page_state.status,
		data: { ...page_state.data, ...merged },
		form: page_state.form,
		error: page_state.error,
		state: page_state.state
	});
}

/**
 * Soft invalidate: refresh document-level page + remote **seeds** from a fetched HTML document
 * without replacing `<body>`, remounting islands, or clearing live query/live instance maps. The
 * router runs it on every navigation (before the body morph — seeds first, DOM second) and
 * `invalidateAll` runs it alone, so Kit remote `form()` success does not view-transition wipe live
 * island state. It is the ONLY seed writer on a navigation and marks the document seeded, so the
 * next island to wake never re-parses. Does **not** auto-refresh live queries — callers that need
 * that use `.refresh()`, or `submit().updates(q)` with server `requested(q).refreshAll()`.
 */
export function apply_soft_invalidate_doc(doc: Document): void {
	if (typeof document === 'undefined') return;
	if (remote_seeds_on) remote_seeds.clear_remote_seeds();
	apply_remote_seed_text(server_channel(doc, REMOTE_SEED_SELECTOR)?.textContent);
	session().mark_remote_seeded();
	apply_page_seed(page_seed_of(doc));
	session().mark_page_seeded();
}

/**
 * Reset per-document session + SSR remote seeds before a new body connects.
 *
 * Do **not** release `query_map` / `live_query_map` entries here — old islands are still mounted,
 * and Kit's LiveQueryProxy throws if its cache entry vanishes mid-render. The release happens in
 * {@link finish_spa_document} after the swap.
 *
 * `next`: the visit of the page going in, made by its navigation (runtime/session.ts `PageVisit`):
 * from here on it is the page's, and the visit of the page going out ends.
 */
export function prepare_spa_document(next?: import('./session.ts').PageVisit): void {
	session().reset(next);
	if (remote_seeds_on) remote_seeds.clear_remote_seeds();
	reset_page();
}

/**
 * After the body swap: departed islands have disconnected, kept ones are still in the page, new
 * ones have only queued their hydrate. Release the Kit query/live instances only departed islands
 * held, so the next page builds fresh ones (a LiveQuery's `#start` is `once`) while a kept island's
 * keep running (#817, e2e/live-query-kept.spec.ts).
 */
export function finish_spa_document(): void {
	if (remote_seeds_on) remote_seeds.release_remote_instances();
}

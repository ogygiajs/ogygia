/**
 * The page store's view of its backend (§6.1, §29.7): core's vary store keeps one lifetime per
 * entry, and a leaf it finds valid is a hit. The backend keeps a leaf for its whole window (`ttl +
 * swr + sie`, capped by `changesAt`), so its stale windows exist in the store at all; this view
 * shows the store a leaf past what the asking request may be served as expired, so that request
 * renders under a ticket of its own, and keeps the stale leaf beside the request for a render that
 * fails (`stale-sie`). A leaf of another build is no leaf: every leaf is build-scoped.
 *
 * @packageDocumentation
 */
import type { PageEntry, VaryBackend, VaryEntry } from './types.ts';

/** How the asking request may be served a leaf: a visitor up to `ttl + swr`, the page store's own
 *  refresh only while it is fresh; null outside a request (a commit's own reads). */
export type Asker = 'visitor' | 'refresh' | null;

export interface PageBackendOptions {
	readonly now: () => number;
	readonly asker: () => Asker;
	/** The build tag every leaf of this build carries. */
	readonly build_tag: string;
	/** A leaf the asking request will render past: kept for a render that fails. */
	readonly stale: (e: VaryEntry<PageEntry> & { kind: 'leaf' }) => void;
}

/** When a leaf stops being served to `asker`, epoch ms (never past the backend's `expires`). */
export function served_until(e: VaryEntry<PageEntry> & { kind: 'leaf' }, asker: Asker): number {
	const { fresh, read } = e.value;
	const fresh_end = read + fresh.ttl * 1000;
	const end = asker === 'refresh' ? fresh_end : fresh_end + fresh.swr * 1000;
	return Math.min(e.expires, end);
}

export function page_backend(
	inner: VaryBackend<PageEntry>,
	o: PageBackendOptions
): VaryBackend<PageEntry> {
	const view = (e: VaryEntry<PageEntry> | null): VaryEntry<PageEntry> | null => {
		if (e === null || e.kind !== 'leaf') return e;
		if (!e.value.tags.includes(o.build_tag)) return null;
		const asker = o.asker();
		if (asker === null) return e;
		const until = served_until(e, asker);
		if (until >= e.expires) return e;
		if (o.now() >= until && o.now() < e.expires) o.stale(e);
		return { ...e, expires: until };
	};
	const out: VaryBackend<PageEntry> = {
		caps: inner.caps,
		meta: inner.meta,
		get: async (key) => view(await inner.get(key)),
		put: (key, entry, opts) => inner.put(key, entry, opts),
		evict: (sel) => inner.evict(sel)
	};
	if (inner.getNow) {
		const now_get = inner.getNow.bind(inner);
		(out as { getNow?: VaryBackend<PageEntry>['getNow'] }).getNow = (key) => view(now_get(key));
	}
	if (inner.keys) (out as { keys?: VaryBackend<PageEntry>['keys'] }).keys = inner.keys.bind(inner);
	if (inner.size) (out as { size?: VaryBackend<PageEntry>['size'] }).size = inner.size.bind(inner);
	return out;
}

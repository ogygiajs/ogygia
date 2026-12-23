/**
 * THE PAGE STORE, AS DEVTOOLS SHOWS IT (postrender §18.2): the `server.postrender` events a request
 * reported, folded into one row per page. With devtools on, the request is the browser's own and is
 * never served from the store, so the store reports what it holds for the page instead: its tree
 * (the keys the backend holds), the walk, the leaf's freshness and tags, and the result of the last
 * key an edge forwarded.
 *
 * @packageDocumentation
 */
import type { DevtoolsEvent } from '@ogygia/core/events';

type StoreEvent = Extract<DevtoolsEvent, { name: 'server.postrender' }>;

export interface PageStoreRow {
	url: string;
	resource: string | null;
	tree: string[];
	walk: [name: string, value: string | null][];
	/** The varies of the nodes the walk reached, in order. */
	nodes: string[];
	/** The last of hit, stale, stored or refused; null when none was reported. */
	outcome: 'hit' | 'stale' | 'stored' | 'refused' | null;
	code: string | null;
	fresh: StoreEvent['fresh'] | null;
	tags: string[];
	bytes: number | null;
	edgeKey: string | null;
}

const OUTCOMES: ReadonlySet<string> = new Set(['hit', 'stale', 'stored', 'refused']);

/** One row per page the events name, in the order each page was first reported. */
export function page_store_rows(events: readonly DevtoolsEvent[]): PageStoreRow[] {
	const rows = new Map<string, PageStoreRow>();
	for (const e of events) {
		if (e.name !== 'server.postrender' || e.url === undefined) continue;
		let row = rows.get(e.url);
		if (row === undefined) {
			row = {
				url: e.url,
				resource: null,
				tree: [],
				walk: [],
				nodes: [],
				outcome: null,
				code: null,
				fresh: null,
				tags: [],
				bytes: null,
				edgeKey: null
			};
			rows.set(e.url, row);
		}
		if (e.op === 'lookup') {
			row.resource = e.resource ?? row.resource;
			row.tree = e.tree ?? row.tree;
		} else if (e.op === 'walk') row.walk = e.walk ?? [];
		else if (e.op === 'node' && e.vary !== undefined) row.nodes.push(e.vary);
		else if (e.op === 'edge-key') row.edgeKey = e.key ?? null;
		else if (OUTCOMES.has(e.op)) {
			row.outcome = e.op as PageStoreRow['outcome'];
			row.code = e.code ?? null;
			if (e.fresh !== undefined) row.fresh = e.fresh;
			if (e.tags !== undefined) row.tags = e.tags;
			if (e.bytes !== undefined) row.bytes = e.bytes;
		}
	}
	return [...rows.values()];
}

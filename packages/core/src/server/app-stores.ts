/**
 * THE APP'S VARY STORES (`app.stores`): one set per process, opened by every cache that keeps renders
 * per vary values (the region render cache, the page store, the peer-doc cache), so an evict by tag
 * or by vary (`app.varyChanged`) reaches each of them. A vary's owner is the app's owner registry's
 * (plugin/owners.ts), asked as each request walks; a hit notes its walk into the request's read set.
 *
 * One global slot: a plugin package and core may load two copies of this module, and both must open
 * their stores in the one set.
 */
import { slot as shared } from '@ogygia/machine';
import { facts_of } from '../plugin/facts.ts';
import { current_registry } from '../plugin/owners.ts';
import { note_vary } from '../plugin/reads.ts';
import { note_served_from_store } from './view.ts';
import { vary_stores } from './vary-store.ts';

type Stores = ReturnType<typeof vary_stores>;

interface StoresSlot {
	stores: Stores | null;
	/** The build entries are written for: the app's Kit version, once the handle module ran. */
	build: string;
}
const slot = shared<StoresSlot>({
	name: 'ogygia.app-stores',
	version: 1,
	make: () => ({ stores: null, build: '' })
});

/** The app's stores (made on first use). */
export function app_stores(): Stores {
	return (slot.stores ??= vary_stores({
		owner: (name) => current_registry()?.owner(name),
		build: () => slot.build,
		note: (request, walk, resource) => {
			const reads = facts_of(request).reads;
			for (const [name, value] of walk) note_vary(reads, name, value);
			// (a region's leaf is a part of the page; a page's, hole's or remote call's is the answer)
			if (resource.kind !== 'region' && resource.kind !== 'peer') note_served_from_store(request);
		}
	}));
}

/** Core only (hooks.ts): the build every store's entries are written for and valid in. */
export function set_store_build(build: string): void {
	slot.build = build;
}

import type { Life } from '@ogygia/machine';
import { regionMount, regionUnmount } from 'ogygia:boot/hooks';

/** A region's component started in the browser: `regionMount` is told (its entry, and the files it
 *  runs from), and the `regionUnmount` that pairs it is owed. Returns what owes it, a child of
 *  `owner`: closing it (or `owner`) tells that `regionUnmount` exactly once. `null`: nothing is
 *  owed (no entry, or no realm hears `regionUnmount`). */
export function client_region_mount(el: Element, owner: Life): Life | null {
	const entry = el.getAttribute('entry');
	if (!entry) return null;
	if (regionMount) regionMount({ el, entry, urls: region_urls(el, entry) });
	if (!regionUnmount) return null;
	const told = owner.child();
	const unmount = regionUnmount;
	told.defer(() => unmount({ el, entry }));
	return told;
}

function region_urls(el: Element, entry: string): string[] {
	const urls: string[] = [];
	for (const u of [entry, el.getAttribute('src')]) {
		try {
			if (u) urls.push(new URL(u, document.baseURI).href);
			// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL, so not a script of the page
		} catch {}
	}
	return urls;
}

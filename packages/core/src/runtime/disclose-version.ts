import { page_data, type PageGlobals } from '../page-globals.ts';

const VERSION = typeof __OGYGIA_VERSION__ !== 'undefined' ? __OGYGIA_VERSION__ : null;

/**
 * Which ogygia this page is on: adds the runtime's full version (the plugin defines it from the
 * installed package) to `window.__ogygia.v`, as Svelte does with `window.__svelte.v`. A Set, since
 * a page can run more than one ogygia (a federated fragment brings its own app's runtime). A page
 * element named `__ogygia` is never written to: only the window's own `__ogygia` holding a Set is.
 */
export function disclose_version(): void {
	if (typeof window === 'undefined' || !VERSION) return;
	(
		page_data('__ogygia', (v) => (v as { v?: unknown } | null)?.v instanceof Set) ??
		((globalThis as PageGlobals).__ogygia = { v: new Set() })
	).v.add(VERSION);
}

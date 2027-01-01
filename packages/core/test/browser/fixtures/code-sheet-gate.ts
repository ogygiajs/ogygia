// The gate two island files' loads wait on (code-sheet-island-a.ts, code-sheet-island-b.ts): each
// puts its sheet in the head, as a bundler's preloader does for a nested island's CSS before a
// top-level await, and finishes only once the test opens the gate, so both loads are in flight
// with both sheets in the head.
let open!: () => void;
/** Resolves once the test calls {@link open_gate}. */
export const gate = new Promise<void>((resolve) => (open = resolve));
/** Lets both island files finish loading. */
export function open_gate(): void {
	open();
}

const seen = new Set<string>();

/** Put the stylesheet `name` (beside this file) in the head, as Vite's `__vitePreload` does: once
 *  per page, and not when a stylesheet link with that URL is already there. */
export function preload_sheet(name: string): void {
	const href = `${new URL('./region-sheet.css', import.meta.url).href}?${name}`;
	if (seen.has(href)) return;
	seen.add(href);
	for (const l of document.head.querySelectorAll('link'))
		if (l.rel === 'stylesheet' && l.href === href) return;
	const link = document.createElement('link');
	link.rel = 'stylesheet';
	link.crossOrigin = '';
	link.href = href;
	document.head.appendChild(link);
}

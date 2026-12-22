import type { BootLink } from './boot-link.ts';
import type { ViewLink } from './view-id.ts';

let link: BootLink | null = null;
/** The boot's view (./view-id.ts), handed only when a plugin turned views on. */
let view: ViewLink | null = null;
// views (runtime/view-id.ts): on only when a plugin asked at build time; off, this folds out
const VIEWS = typeof __OGYGIA_VIEWS__ !== 'undefined' ? __OGYGIA_VIEWS__ : false;

/**
 * Take the boot's link (./boot-link.ts `BootLink`): what a lazy chunk's `init` does as the boot
 * imports it (the hydrate core, the router's navigation, interaction replay). Every module those
 * chunks share reads it here; the boot never imports this module
 * (test/runtime-boot-svelte-free.test.ts).
 */
export function init(boot: BootLink, views?: ViewLink): void {
	link = boot;
	if (VIEWS) view = views ?? null;
}

/** The boot's link, once a lazy chunk was handed it. */
export function boot_link(): BootLink {
	if (link === null) throw new Error(code_line('slot_not_linked', { name: 'boot' }));
	return link;
}

/** The boot's view, handed with its link when views are on (read only under `__OGYGIA_VIEWS__`). */
export function view_link(): ViewLink {
	if (view === null) throw new Error(code_line('slot_not_linked', { name: 'view' }));
	return view;
}

/** The boot's link, or `null` where no boot handed one (the server's render, a harness). */
export function boot_link_or_null(): BootLink | null {
	return link;
}

/**
 * The runtime's lazy chunks' own copy of the messages contract's `code_line` (../contract/message-link.ts): a code's
 * line without its wording, `[ogygia] <link>`. A lazy chunk never imports a module the boot imports, so it cannot import the contract's
 * (a module both import is split into a file of its own). test/message-links.test.ts pins it to
 * `code_line` byte for byte.
 */
export function code_line(code: string, a?: unknown): string {
	let query = '';
	if (a && typeof a === 'object') {
		const params = new URLSearchParams();
		for (const name in a) {
			const value = (a as Record<string, unknown>)[name];
			if (value != null && value !== '') params.set(name, String(value).slice(0, 300));
		}
		query = params.toString();
	}
	// oxlint-disable-next-line ogygia/one-message-link -- a lazy chunk may not share a module with the boot (compiler test/runtime-boot-svelte-free.test.ts); pinned to code_line by test/message-links.test.ts
	return `[ogygia] https://ogygiajs.dev/e/${code}${query ? `?${query}` : ''}`;
}

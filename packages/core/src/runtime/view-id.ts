/**
 * THE VIEW ID: the browser's own name for what it shows now, minted at boot (or by the head's early
 * start of its holes, ../early-holes.ts `viewed_fetch`, which the runtime goes on with) and per
 * router navigation, and sent as `x-ogygia-view` on the hole and answer fetches the runtime makes, so a
 * vary owner that keeps exposures can join a document's holes to their view (flags spec §2.6). It
 * is never in the HTML or a capability: a stored copy of a page serves every visitor alike, and
 * each mints its own. No view id is in a hole's capability: the browser sends its own, so two
 * visitors served one stored page never share one. Only when a plugin turned views on at build time (`b.views()`); off, all of
 * it folds out (each caller reads `__OGYGIA_VIEWS__` itself, so its `if` folds where it is).
 */

/** The header the server reads (server/view.ts `VIEW_HEADER`). */
import { random } from '@ogygia/machine';

export const VIEW_HEADER = 'x-ogygia-view';

/** The `Symbol.for` name of the global the head parks the document's first view id on, when it
 *  started holes (../early-holes.ts `viewed_fetch`), until {@link view_id} takes it. */
export const VIEW_KEY = 'ogygia.view';

/** The view shown now ('' until the first is minted). */
let current = '';

/** A fresh view id: 16 random bytes, base64url. */
export function mint_view(): string {
	let s = '';
	for (const b of random.bytes(16)) s += String.fromCharCode(b);
	return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The view shown now: the one the head's early start sent its holes with, else minted on first
 *  use, at boot. */
export function view_id(): string {
	return current || next_view(early_view() || mint_view());
}

/** The view id the head minted for the holes it started (../early-holes.ts), taken once. */
function early_view(): string {
	const host = globalThis as Record<symbol, unknown>;
	const key = Symbol.for(VIEW_KEY);
	const view = host[key];
	delete host[key];
	return typeof view === 'string' ? view : '';
}

/** A router navigation: a new view, from now on (`view`: the one to go on with). */
export function next_view(view: string = mint_view()): string {
	return (current = view);
}

/** The view as the boot hands it to its lazy chunks (./boot-link.ts `linked`, ./lazy-link.ts
 *  `view_link`): a lazy chunk never imports a boot module, so the router's navigation reads the one
 *  view id the boot's hole fetches send through this. */
export const VIEW_LINK: ViewLink = {
	header: VIEW_HEADER,
	id: view_id,
	next: next_view,
	mint: mint_view
};
export interface ViewLink {
	readonly header: string;
	readonly id: () => string;
	readonly next: () => string;
	readonly mint: () => string;
}

import type { RequestEvent } from '@sveltejs/kit';
import { check, check_event } from './check.ts';
import { OgygiaError } from './messages.ts';
import { Ids, step_of } from './pass.ts';
import { slot } from './requests.ts';
import type {
	CheckOptions,
	ElementRewrite,
	PageRewrite,
	Rewrite,
	RewriteContext,
	WholePageRewrite
} from './types.ts';

export type {
	CheckOptions,
	ElementRewrite,
	PageRewrite,
	Rewrite,
	RewriteCheck,
	RewriteContext,
	RewriteElement,
	RewriteKind,
	RewriteResult,
	RewriteSheet,
	WholePageRewrite
} from './types.ts';

/**
 * A rewrite of the HTML ogygia sends, as a Kit handle. List it before `ogygia.handle()`, and
 * `rewrite()` (from `@ogygia/rewrite/vite`) beside `ogygia()` in vite.config:
 *
 * ```ts
 * // src/hooks.server.ts
 * import { sequence } from '@sveltejs/kit/hooks';
 * import * as ogygia from 'ogygia/server';
 * import { rewrite } from '@ogygia/rewrite';
 *
 * const components = rewrite({
 * 	match: 'x-',
 * 	async render(elements, ctx) {
 * 		return elements.map((el) => ({ html: renderElement(el.html), sheets: [] }));
 * 	}
 * });
 * export const handle = sequence(components, ogygia.handle());
 * ```
 *
 * - `{ match, render }`: the outermost elements `match` picks go to `render`, one call per chunk of
 *   the page (and per region answer), which returns one `{ html, sheets }` per element. A failed
 *   batch is retried one element at a time; an element that still fails goes out as ogygia rendered
 *   it, said with its code. Each sheet goes out once per key: into the head, or inline at its first
 *   use once the head has gone.
 * - `{ page }`: the whole document or region answer. The document is held until its last chunk.
 *   The value also has `.html(str)`, the page function on a plain string.
 *
 * An element `render` gets with `restored: true` is one ogygia puts back for Svelte: render its
 * plan (its children inside `<slot>` wrappers, `og-shadow="key …"` naming its shadow sheets,
 * optionally `og-keep="attr …"`), and carry every other `og-*` mark along wherever you move a node.
 * Its plan may say how the restored root is handed to the component: `og-handoff="adopt"` (the
 * default: the component keeps the server's tree) or `og-handoff="replace"` (the server's tree goes
 * the first time the upgraded component writes into its root, for a component that renders next to
 * whatever its root holds; what is added to the root while its own `ogygia:restored` event is
 * dispatched is the listener's, even a render the listener starts, so a listener renders after the
 * event, `queueMicrotask`, to hand off). Each restored host then hears `ogygia:restored` (bubbles,
 * composed, `detail: { host, root }`): its root holds the server's tree and sheets, its light DOM
 * and attributes are Svelte's again. Listen for it rather than hooking `attachShadow`: a host not
 * yet defined gets a declarative root (in browsers that can make one). The document's own hosts
 * hear it while the page parses (a listener must be in a classic `<head>` script to hear it); a
 * region answer's or an incoming page's hosts once they are in the page, which may be after an
 * already defined host's component upgraded.
 *
 * Several rewrites run in the order they are listed, on one marking of the HTML: a later one sees
 * an earlier one's output. `.check(html, { kind, csr })` runs the whole round trip on one piece of
 * markup, for a test.
 */
export function rewrite(definition: ElementRewrite): Rewrite;
export function rewrite(definition: PageRewrite): WholePageRewrite;
export function rewrite(definition: ElementRewrite | PageRewrite): Rewrite | WholePageRewrite {
	const step = step_of(definition);
	const handle: Rewrite = Object.assign(
		(({ event, resolve }) => {
			if (!slot.live) throw new OgygiaError('rewrite_plugin_missing');
			if (slot.started.has(event.request)) throw new OgygiaError('rewrite_after_ogygia');
			const steps = slot.by_request.get(event.request);
			if (steps) steps.push(step);
			else slot.by_request.set(event.request, [step]);
			return resolve(event);
		}) as Rewrite,
		{ check: (html: string, options?: CheckOptions) => check([step], html, options) }
	);
	const page = step.page;
	if (page === null) return handle;
	return Object.assign(handle, {
		html: async (html: string, ctx: Partial<RewriteContext> = {}) => {
			const event: RequestEvent = ctx.event ?? check_event();
			const kind = ctx.kind ?? 'document';
			const names = new Ids();
			return page(html, {
				kind,
				csr: ctx.csr ?? false,
				url: ctx.url ?? event.url,
				event,
				signal: ctx.signal ?? event.request.signal,
				id: ctx.id ?? (() => names.next(kind === 'region'))
			});
		}
	});
}

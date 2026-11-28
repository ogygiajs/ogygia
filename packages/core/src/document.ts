/**
 * `document()` — the document a region stands in.
 *
 * ogygia's one primitive is the region: component + props with rendering and waking rules. Every
 * region so far has lived inside a document that Kit happened to serve. `document()` is the other
 * half: given a region value, mint the COMPLETE ogygia document around it — doctype, head
 * (`<svelte:head>` content, scoped-CSS links, the runtime bootstrap), body (the region's HTML,
 * `<ogygia-region>` shells, props sidecars) — returned as a `Response` you can serve from anywhere:
 * a `handle` in hooks, a `+server.ts` endpoint, the profiler. No URL, no routing, no "page"
 * semantics — where it's served is the caller's business.
 *
 * It renders through `<Region of={…}>` inside the live request (Kit's `getRequestEvent()` ALS), so
 * ALL the per-request machinery regions already have simply applies: `claim_region_css` links each
 * scoped stylesheet once, props sidecars ride next to their shells, islands inside wake on their own
 * schedules, and the emitted markup is a standard ogygia page — the SPA router body-swaps into and
 * out of it like any Kit-served page.
 *
 * Deliberately NOT the app's `app.html`: that template belongs to Kit's build and does not exist at
 * runtime. The shell here is ogygia's own, minimal one — extra head content goes through
 * `<svelte:head>` in the components or the `head` option.
 *
 * Server-only (it renders): call it from a handle / endpoint / server module.
 */
import { render } from 'svelte/server';
import { devalue_text } from './server/devalue-text.ts';
import type { Component } from 'svelte';
import Region from './Region.svelte';
import { PageSeed } from './server/page-seed.ts';
import { page_seed_reducers } from './server/page-stream.ts';
import { analyze } from './seed-refs.ts';
import { WIRE_FORMAT_JSON } from './server/props-wire.ts';
import { OG_FORMAT, OGYGIA_DEV_HMR, OGYGIA_PAGE } from './wire-markup.ts';
import {
	HAS,
	runtime_reads_env,
	runtime_url,
	router_enabled,
	view_transitions
} from 'ogygia:server';
import { F_PAGE } from './contract/features.ts';
import { dev_hmr_url } from './dev-hmr-url.ts';
import { runtime_bootstrap } from './server/entry-location.ts';
import { current_facts } from './plugin/facts.ts';
import { live_event } from './server/live-event.ts';
import { kit_render_context, type KitPage } from './server/kit-context.ts';
import { open_ask_scope, read_seed_ask, record_page } from './page-seed-registry.ts';
import { shape_page_data, unshipped_attr } from './server/seed-shape.ts';
import { page_context_script } from './context-registry.ts';

const RULES =
	import.meta.env?.DEV || (typeof __OGYGIA_RULES__ !== 'undefined' ? __OGYGIA_RULES__ : false);

import { escape_text } from './escape.ts';
import { mark_attr, response_mark } from './server/response-mark.ts';
import { early_holes_head, take_early_holes } from './early-holes-head.ts';
import { add_early_holes_csp, with_early_holes_meta_csp } from './server/early-holes-csp.ts';
import { next_tag } from './wire-markup.ts';
import {
	page_declares_router_meta,
	page_declares_runtime_script,
	page_declares_dev_hmr_script,
	runtime_first
} from './server/head-presence.ts';
import { page_code_origins } from './server/page-code-origins.ts';
import { env_seed_script } from './server/env-seed.ts';
import type { RegionValue } from './region.ts';

export interface DocumentOptions {
	/** `<title>` — used only when no component set one via `<svelte:head>` (the component wins). */
	title?: string;
	/** Raw extra head HTML (meta tags, fonts, …), appended after the rendered head. */
	head?: string;
	/** HTTP status (default 200). */
	status?: number;
	/** Extra/override response headers. `content-type` and `cache-control: no-store` are the defaults
	 *  (under an eligible FREEZE request the cache-control default is left to the verdict). */
	headers?: HeadersInit;
	/** `<html lang>` (default 'en'). */
	lang?: string;
	/** Seed for `$app/state` inside islands (`page.data`/`params`/`url`, `route.id`, `form`). The router
	 *  passes it so islands on a rendered page read `$page` just like on a Kit-served page. Promises in
	 *  `data`/`form` aren't streamed here — a non-serializable leaf is left out where it sits. */
	pageState?: {
		url?: { href?: string };
		params?: Record<string, string | undefined>;
		route?: { id: string | null };
		status?: number;
		data?: unknown;
		form?: unknown;
		error?: unknown;
	};
}

/** The `page` object Kit's server `$app/state` answers from (Kit's `props.page` shape), built from
 *  the caller's seed when the router passed one, else from the live request (URL, status) with
 *  empty data — so `page.url`/`page.status` are always true and `page.data` never throws on any
 *  ogygia-rendered document. Also RECORDED into the request's page snapshot, so the nested island
 *  renders under this document rebuild the same context (see server/kit-context.ts). */
function kit_page_context(options: DocumentOptions): KitPage {
	const s = options.pageState;
	const href = s?.url?.href ?? live_event()?.url?.href;
	const page: KitPage = {
		url: href ? new URL(href) : undefined,
		params: s?.params ?? {},
		route: s?.route ?? { id: null },
		status: s?.status ?? options.status ?? 200,
		data: s?.data ?? {},
		form: s?.form ?? null,
		error: s?.error ?? null,
		state: {}
	};
	// The document root has no client code of its own: it can call no remote (`[]`); the regions
	// inside it record what theirs can.
	record_page(
		{
			url: href ? { href } : undefined,
			params: page.params,
			route: page.route,
			status: page.status,
			data: page.data,
			form: page.form,
			error: page.error
		},
		// the routeless document root asks for nothing itself: the regions inside it record their own
		// asks (their build knows what each island reads), and the seed below follows them
		false,
		[]
	);
	return page;
}

/**
 * Render a region into a complete ogygia document and return it as a `Response`.
 *
 * ```ts
 * import { document } from 'ogygia/server';
 * import { region } from 'ogygia';
 *
 * return document(region(Dashboard, { stats }), { title: 'ogygia profiler' });
 * ```
 */
export async function document(
	of: RegionValue | PromiseLike<RegionValue>,
	options: DocumentOptions = {}
): Promise<Response> {
	// `<Region of>` accepts exactly what callers hold — a region value or its promise. Rendered inside
	// the current request so css-claiming and props capture key off the live RequestEvent.
	// the regions' seed asks of THIS render are collected (a router page has no Kit page bag)
	open_ask_scope();
	const r = await render(Region as unknown as Component<{ of: unknown }>, {
		props: { of: await of },
		context: kit_render_context(kit_page_context(options))
	});

	const head: string[] = [];
	// The component's own <svelte:head> (title, meta, region-CSS links Region claimed) comes first —
	// it is the page's voice; the option only fills gaps.
	head.push(r.head);
	if (options.head) head.push(options.head);
	const head_so_far = () => head.join('');
	if (options.title && next_tag(head_so_far(), 'title', 0) === null) {
		head.push(`<title>${escape_text(options.title)}</title>`);
	}
	// The same three injections the handle makes into a Kit page, presence-checked the same way
	// (head-presence guards against prose false-matches). The runtime bootstrap is unconditional —
	// a document with islands needs it with or without the SPA router.
	if (router_enabled && !page_declares_router_meta(head_so_far())) {
		head.push(`<meta name="ogygia-router" content="${view_transitions ? 'vt' : 'plain'}">`);
	}
	if (runtime_url && !page_declares_runtime_script(head_so_far())) {
		// (its location, with its static imports' preloads — the same bootstrap a Kit page gets)
		head.push(runtime_bootstrap());
	}
	if (dev_hmr_url && !page_declares_dev_hmr_script(head_so_far())) {
		head.push(`<script type="module" ${OGYGIA_DEV_HMR} src="${dev_hmr_url}"></script>`);
	}
	// THE EARLY START (early-holes.ts): this document's `load` holes asked for during the parse
	const early = take_early_holes();
	head.push(early_holes_head(early));
	// Page-state seed (`$app/state` inside islands) — the same `application/ogygia-page` side-channel the
	// handle injects for a Kit page, built here from the caller's snapshot (router-rendered pages).
	// SEED ONLY WHEN READ, ONLY WHAT IS READ — the law a Kit page's seed follows: the regions rendered
	// above recorded their asks. None asked → no island reads the page, nothing ships (a profiler
	// report page shipped its whole 2.9 MB report here, read by nobody). Outside a request the handle
	// owns there are no asks to read, and the whole slice ships as before.
	// RESPONSE-MARK: the request's mark, so a handle writing into this response agrees (outside a
	// request, the document's own)
	const mark_key: object = live_event()?.request ?? {};
	const ask = HAS & F_PAGE && options.pageState ? read_seed_ask() : undefined;
	if (HAS & F_PAGE && options.pageState && (!ask || ask.wanted)) {
		const s = options.pageState;
		const data = ask ? shape_page_data(s.data, ask.keys) : s.data;
		// Same lanes as the handle's seed: native JSON when the slice is JSON-exact, devalue otherwise.
		const payload = PageSeed.serialize(
			{
				url: s.url,
				params: s.params as Record<string, string> | undefined,
				route: s.route,
				status: s.status,
				data,
				form: s.form,
				error: s.error
			},
			(v: unknown) => devalue_text(v, page_seed_reducers),
			// (form/error absent → serialized as null, which is JSON)
			analyze(data).json && analyze(s.form ?? null).json && analyze(s.error ?? null).json
		);
		if (payload) {
			const format = payload.json ? ` ${OG_FORMAT}="${WIRE_FORMAT_JSON}"` : '';
			head.push(
				`<script type="application/ogygia-page" ${OGYGIA_PAGE}${format}${mark_attr(mark_key)}${RULES && ask ? unshipped_attr(s.data, ask.keys) : ''}>${payload.text}</script>`
			);
		}
	}
	const request = live_event()?.request;
	if (request && (read_seed_ask()?.env || runtime_reads_env() !== null)) {
		const env_script = env_seed_script(request);
		if (env_script) head.push(env_script);
	}

	// The runtime bootstrap goes before any script the component's head carries (after its non-JS
	// head content) — the same order the handle gives a Kit page (head-presence.ts `runtime_first`).
	const head_html = early.length
		? with_early_holes_meta_csp(
				runtime_first(head.join(''), null, page_code_origins(), response_mark(mark_key))
			)
		: runtime_first(head.join(''), null, page_code_origins(), response_mark(mark_key));
	const html = `<!doctype html>\n<html lang="${escape_text(options.lang ?? 'en')}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${head_html}</head><body>${r.body}${page_context_script()}</body></html>`;

	const headers = new Headers({ 'content-type': 'text/html; charset=utf-8' });
	// Programmatic documents are rendered per request — `no-store` by default, cacheable ones
	// override via `headers`. Under a render a plugin may store (`facts.storable`) the store's verdict
	// owns this header instead (stored → `public, s-maxage`; refused → `private, no-store`):
	// stamping it here would read as the APP refusing, and no router page could ever be stored.
	if (!current_facts()?.storable) headers.set('cache-control', 'no-store');
	if (options.headers) {
		for (const [k, v] of new Headers(options.headers)) headers.set(k, v);
	}
	// (the early start's script under the caller's policy: server/early-holes-csp.ts)
	if (early.length) add_early_holes_csp(headers);
	return new Response(html, { status: options.status ?? 200, headers });
}

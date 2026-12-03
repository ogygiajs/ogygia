/**
 * A held region's server render to HTML (`__renderHtml` of a region binding): the component's body,
 * prefixed with its island's stylesheet links and the region-CSS links its nested regions put in the
 * head — the page never imported a server-picked component, so its CSS is on no page stylesheet.
 * ONE copy for every island (the compiler used to inline this into each binding: hundreds of copies
 * of the same code in the server bundle, parsed at every cold start).
 *
 * A fresh render root: it sees the page of the render (server/render-page.ts) like every other root
 * ogygia starts — awaited first, so a region a remote call renders reads its page's `page.data`.
 */
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { region_css } from 'ogygia:server';
import { region_css_tags } from './html-scan.ts';
import { held_root_context, kit_page_facts_tail, kit_page_ready } from './kit-context.ts';
import { OGYGIA_REGION_CSS } from '../wire-markup.ts';
import { nested_context } from '../nested.ts';

/** Whether `props` hold code the caller wrote: a function (a callback, a snippet), an accessor, or
 *  an object that is not plain data (its methods), at any depth. The build's answer covers the
 *  region's own tree, never that code, so such props keep the page lookup. */
function holds_code(props: Record<string, unknown>): boolean {
	const todo: unknown[] = [props];
	const seen = new Set<object>();
	while (todo.length > 0) {
		const value = todo.pop();
		if (typeof value === 'function') return true;
		if (value === null || typeof value !== 'object' || seen.has(value)) continue;
		seen.add(value);
		const proto: unknown = Object.getPrototypeOf(value);
		if (proto !== Object.prototype && proto !== Array.prototype && proto !== null) return true;
		for (const key of Reflect.ownKeys(value)) {
			const own = Object.getOwnPropertyDescriptor(value, key)!;
			if (own.get || own.set) return true;
			todo.push(own.value);
		}
	}
	return false;
}

export async function render_region_html(
	component: Component<Record<string, unknown>>,
	module_url: string,
	props: Record<string, unknown>,
	/** the region wakes: its component hydrates over this HTML */
	wakes = false,
	region_id: string | null = null
): Promise<string> {
	await kit_page_ready(null, region_id !== null && holds_code(props) ? null : region_id);
	// (its HTML reaches the page opaque to Kit — fetched, or morphed in — and its head is dropped
	// but for its region-CSS links: a held region's root, as region.ts's inline render is)
	const base = held_root_context();
	// A region that wakes renders in the context its hydrate gets (`nested_context`, both legs), so
	// the regions inside it take the same branch on both: inline, the nested rule
	// (test/browser/held-region-hole.test.ts)
	const context = wakes ? nested_context(base) : base;
	const r = await render(component, { props, context });
	const own: string[] = [];
	for (const href of region_css(module_url))
		own.push(`<link rel="stylesheet" href="${href}" ${OGYGIA_REGION_CSS}>`);
	return `${own.join('')}${region_css_tags(r.head)}${r.body}${kit_page_facts_tail()}`;
}

/**
 * THE REGION-CSS TAG — one place that turns a region's CSS href into head markup, for every emitter
 * (Region.svelte's island / held dual / content body sheets, the handle's hole-answer sheets).
 *
 * Two shapes, one channel: under Kit's `inlineStyleThreshold` the build kept the asset's text in
 * the island-deps handoff (`region_css_inline`), and the tag is `<style data-ogygia-region-css="href">`
 * — no request before first paint; otherwise it is the `<link rel="stylesheet" … data-ogygia-region-css>`
 * it always was. Both carry the resolved href as the channel's identity: the runtime hoists either
 * from a fetched answer into `<head>` and dedupes them against what the page already has by that
 * value, and the router keys a head `<style>` on it across swaps.
 */
import { region_css_inline } from 'ogygia:server';
import { escape_attr as attr } from '../escape.ts';
import { OG_OWNER, OGYGIA_REGION_CSS } from '../wire-markup.ts';
import { claim_inline_style } from './inline-styles.ts';

/**
 * @param href the handoff's public href (the `islandCss()` value — the inline lookup key)
 * @param resolved the same href through `asset()` (base / assets applied) — what the tag carries
 * @param owner the fingerprint of the region that wrote it (context.ts `head_owner_attr`), or ''
 */
export function region_css_tag(href: string, resolved: string, owner = ''): string {
	const own = head_owner_attr(owner);
	const text = region_css_inline(href);
	// @why a sheet inlined once the page's policy went out (a deferred or router answer, a late streamed region, a fragment) is blocked under a strict style-src; its built file is linked instead (test: packages/core/test/region-css-inline.test.ts › a kept sheet written once the request is sealed links to its built file)
	if (text !== null && claim_inline_style(href, text)) {
		return `<style ${OGYGIA_REGION_CSS}="${attr(resolved)}"${own}>${text}</style>`;
	}
	// DEV: the href is the island's module (Vite serves component CSS only inside it; the runtime
	// imports it for its styles). As a stylesheet link the browser fetched the JS a second time as
	// CSS — an empty sheet, and an error per island in engines that are strict about the MIME type.
	// As a modulepreload, the fetch is the one the runtime's import() uses. (Every runtime path finds
	// these tags by `data-ogygia-region-css`, whatever their rel; a built app's hrefs are `.css`.)
	if (!is_css_href(href))
		return `<link rel="modulepreload" href="${attr(resolved)}" ${OGYGIA_REGION_CSS}${own}>`;
	return `<link rel="stylesheet" href="${attr(resolved)}" ${OGYGIA_REGION_CSS}${own}>`;
}

/**
 * THE HEAD-TAG OWNER: a head tag a region writes names the region it belongs to by its fingerprint
 * (`data-og-owner`), the outermost island around it. A navigation that keeps that region keeps the
 * tag even when the next page's head lacks it: the server skips rendering a region the browser
 * already has (`x-ogygia-known`), and with it every tag its inner islands write (#806,
 * runtime/region-sheets.ts `release_head_nodes`). '' (no owner): no attribute.
 */
export function head_owner_attr(owner: string): string {
	return owner ? ` ${OG_OWNER}="${attr(owner)}"` : '';
}

/** `….css` or `….css?…` (string search: one per region CSS tag). */
function is_css_href(href: string): boolean {
	const q = href.indexOf('?');
	return (q === -1 ? href : href.slice(0, q)).endsWith('.css');
}

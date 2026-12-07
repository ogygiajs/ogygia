import type { Handle, RequestEvent } from '@sveltejs/kit';
import type { MatchSpec } from './scan.ts';

/** `'document'`: a page render. `'region'`: a region answer (a hole, a lake remount). */
export type RewriteKind = 'document' | 'region';

/** What ogygia knows about the HTML being rewritten. */
export interface RewriteContext {
	/** `'document'`: a page render. `'region'`: a region answer (a hole, a lake remount). */
	kind: RewriteKind;
	/** Kit hydrates the whole page. Always `false` for a region answer. */
	csr: boolean;
	/** The URL of the request being answered. */
	url: URL;
	/** The request being answered. */
	event: RequestEvent;
	/** Fires when the request is cancelled (the visitor left): stop the render, nothing reads it. */
	signal: AbortSignal;
	/** A new id on each call, unique within the page, parts it loads later included: `"1"`, `"2"`, …
	 *  in a document response, and with a short random prefix of the answer's own in a region answer
	 *  or a page the router fetches (`"k3x9ab2-1"`), so it never clashes with the page it lands in.
	 *  For an `id` and the `for` or `aria-*` that names it. Equal elements in one batch are rendered
	 *  once, unless that render took an id: then each repeat gets a render, and ids, of its own. */
	id(): string;
}

/** One outermost element `match` picked, as `render` gets it. */
export interface RewriteElement {
	/** The tag name, lower-case. */
	readonly name: string;
	/** Its outer HTML. ogygia's marks inside are numbered from 0, so the same element has the same
	 *  bytes on every page: a cache can key on `html`. */
	readonly html: string;
	/** ogygia puts this element back for Svelte before anything hydrates (it carries `og-h`):
	 *  render its plan (its children inside `<slot>` wrappers, `og-shadow`, optionally `og-keep`
	 *  and `og-handoff="adopt" | "replace"`). When `false`, render it any way you like. */
	readonly restored: boolean;
}

/** A sheet a render needs, sent once per key per response (the first one with a key wins). A
 *  restored host names the sheets for its shadow root by key in `og-shadow`, whatever their scope. */
export interface RewriteSheet {
	/** The sheet's name, with no HTML whitespace (space, tab, line feed, form feed, carriage
	 *  return), since `og-shadow` lists keys split by it: a key with one fails the element
	 *  (`rewrite_element_failed`), a page sheet too. */
	key: string;
	css: string;
	/** Does the document apply it too. `'page'`: a `<style>` the document applies (and any shadow
	 *  root that names it). `'shadow'`: a `<template>` only shadow roots that name it use. */
	scope: 'page' | 'shadow';
	/** Attributes written on the sheet's `<style>` or `<template>` tag after its key (a `media`, a
	 *  library's own marker), values escaped. A name is a plain attribute name, and never an `on…`
	 *  handler, an `og-` / `data-og-` / `data-ogygia-` / `ogygia-` mark, `is`, `xmlns…` or
	 *  `shadowroot…`: a render that asks for one fails like any invalid result. A shadow root that
	 *  names the sheet adopts its CSS and its `media`; the others are on the tag only. A `nonce` is
	 *  the rendering request's: it fits a document response's own sheets, never a region answer's or
	 *  an incoming page's, which go into the page's head under the page's nonce. */
	attrs?: Readonly<Record<string, string>>;
	/** The elements that need this sheet in their shadow root too: a tag name (`x-button`), a class
	 *  (`.sc-x-button`), or `'*'` (every restored element whose render wrote an `og-shadow`). Each restored host of the response
	 *  whose own tree (what its shadow root will hold) has a matching element gets the key added to
	 *  its `og-shadow`, after the keys its render named. Only sheets the response declared before the
	 *  host is sent count: from any render, in any chunk before it or its own. */
	usedBy?: string | readonly string[];
}

/** One element's render: its HTML and the sheets it needs. A string is shorthand for `{ html }`. */
export type RewriteResult = string | { html: string; sheets?: readonly RewriteSheet[] };

/** A rewrite of the elements `match` picks. */
export interface ElementRewrite {
	/** Which elements go to `render`: every custom element whose name starts with this prefix,
	 *  exactly these names, or the names this test accepts. Only the outermost match is sent; a match
	 *  inside it goes with it. A test that throws fails only the element it was asked about
	 *  (`rewrite_element_failed`). */
	match: MatchSpec;
	/** Elements inside a matched element that `render` never sees: the same forms as `match`, on any
	 *  tag name, or a test that also gets `el.restored` (the element is one ogygia restores, it
	 *  carries `og-h`). Each outermost one is swapped for `<og-held og-i="N"></og-held>` (N from 0 in each
	 *  element) before `render`, and put back wherever the render left its mark, with the attributes
	 *  the render wrote on the mark (the render's value wins; `class` tokens are joined). A mark the
	 *  render dropped, repeated or made up fails the element (`rewrite_held_lost`); a held element
	 *  with no end tag of its own fails it too (`rewrite_held_unclosed`), and so does a test that
	 *  throws (`rewrite_element_failed`). */
	hold?:
		| string
		| readonly string[]
		| ((name: string, el: { readonly restored: boolean }) => boolean);
	/** Elements whose CHILDREN `render` never sees (the forms of `hold`). The element stays, with
	 *  one `<og-held og-i="N"></og-held>` as its only child (numbered with `hold`'s marks) and an
	 *  `og-hc` mark of ogygia's to carry along; after `render` its children go back inside it, in
	 *  place of the mark, or at its start when the render moved the mark away (the moved mark goes).
	 *  A dropped element or mark fails the element (`rewrite_held_lost`), as `hold`'s do. */
	holdContent?:
		| string
		| readonly string[]
		| ((name: string, el: { readonly restored: boolean }) => boolean);
	/** Renders a batch: one result per element, in order. Called once per chunk of the page with
	 *  that chunk's elements, and once per region answer, plus one call for repeats when the render
	 *  took an id (`ctx.id()`): each repeat of an equal element then renders again. */
	render(
		elements: readonly RewriteElement[],
		ctx: RewriteContext
	): Promise<readonly RewriteResult[]> | readonly RewriteResult[];
}

/** A rewrite of the whole document or region answer. */
export interface PageRewrite {
	/** The whole document, or the whole region answer. A document it runs on is held until its last
	 *  chunk and rewritten once. */
	page(html: string, ctx: RewriteContext): Promise<string> | string;
}

/** What `.check()` found. */
export interface RewriteCheck {
	/** The HTML as ogygia would send it (marked, rewritten, settled, the restorer in place). */
	html: string;
	/** What went into `<head>` (a document), or what an answer carries for the head. */
	head: readonly string[];
	/** How many hosts ogygia restores: those whose render wrote an `og-shadow`. A render that hands
	 *  the markup back unchanged leaves nothing to restore, so this is 0. */
	restored: number;
	/** Each element whose render failed, with the reason; each one went out as ogygia rendered it. */
	failed: readonly { name: string; error: string }[];
	/** The parsed and restored DOM, when there is a DOM (vitest browser mode, jsdom); else `null`. */
	dom: Document | DocumentFragment | null;
	/** Each restored host whose light DOM is not exactly what Svelte rendered. */
	mismatches: readonly string[];
}

/** The response `.check()` stands in for. */
export interface CheckOptions {
	/** Default `'region'`. */
	kind?: RewriteKind;
	/** Default `false`. */
	csr?: boolean;
	/** Default: a GET for `/`. */
	event?: RequestEvent;
}

/** A rewrite: the Kit handle to list before `ogygia.handle()`. */
export type Rewrite = Handle & {
	/** The whole round trip on one piece of markup, for a test: mark, this rewrite, settle, then
	 *  (with a DOM) parse and restore, comparing every restored host with Svelte's original. */
	check(html: string, options?: CheckOptions): Promise<RewriteCheck>;
};

/** A page rewrite: also runs on a plain string. */
export type WholePageRewrite = Rewrite & {
	/** The page function on a plain string, outside any request (a proxy, a script). No marks. */
	html(html: string, ctx?: Partial<RewriteContext>): Promise<string>;
};

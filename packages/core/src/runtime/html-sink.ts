import { page_hook } from '../page-globals.ts';
import { may_declare_closed_root, note_closed_roots } from './closed-roots.ts';
import { OGYGIA_NOSCRIPT_TEXT } from '../wire-markup.ts';

declare const VERIFIED: unique symbol;

const note_parsed: (parsed: DocumentFragment | Document) => void = $rules(function note_parsed(
	parsed: DocumentFragment | Document
): void {
	page_hook('__og_parsed')?.(parsed);
});

/** HTML a voucher of this module vouched for: the only input the sink takes. */
export type VerifiedHtml = string & { readonly [VERIFIED]: true };

/**
 * Defense-in-depth: only fetch region HTML from same-origin capability URLs. Mint always emits a
 * path-only URL (`resolve(DEFAULT_ISLANDS_ENDPOINT)?…`). Absolute / protocol-relative endpoints would
 * require prior HTML injection — still reject them so the runtime is not an XSS amplifier.
 * True when `endpoint` resolves to same-origin http(s).
 */
export function is_allowed_region_endpoint(
	endpoint: string,
	page_origin: string = location.origin
): boolean {
	if (typeof endpoint !== 'string' || endpoint.length === 0) return false;
	try {
		const url = new URL(endpoint, page_origin);
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
		if (url.origin !== page_origin) return false;
		return true;
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL: refused (fail closed)
	} catch {
		return false;
	}
}

/** After fetch: reject opaque redirects that left the page origin. */
export function is_same_origin_response(
	res: Response,
	page_origin: string = location.origin
): boolean {
	if (!res.url) return true;
	try {
		return new URL(res.url).origin === page_origin;
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL: refused (fail closed)
	} catch {
		return false;
	}
}

/** A region endpoint's answer (a hole, a batch's parcel, a 204's marker): vouched when the endpoint
 *  is same-origin and the response ended there. Null otherwise. */
export function vouch_region_answer(
	endpoint: string,
	res: Response,
	text: string
): VerifiedHtml | null {
	return is_allowed_region_endpoint(endpoint) && is_same_origin_response(res)
		? (text as VerifiedHtml)
		: null;
}

/** A page the router fetched: vouched when the address it landed on is this origin. Null otherwise. */
export function vouch_page_answer(landed: URL, html: string): VerifiedHtml | null {
	return landed.origin === location.origin ? (html as VerifiedHtml) : null;
}

/** HTML the page itself holds (a region's own markup, a record the server wrote into the page):
 *  exactly as trusted as the page. */
export function vouch_page_html(html: string): VerifiedHtml {
	return html as VerifiedHtml;
}

/** An answer of the app's own remote transport (Kit's remote functions: its own endpoint, its own
 *  same-origin fetch): HTML our server rendered in-process. */
export function vouch_remote_answer(html: string): VerifiedHtml {
	return html as VerifiedHtml;
}

/**
 * A page's whole document (the router's next page, a soft refresh), parsed the way a region's
 * answer is ({@link parse_region_html}): written by the DSD-aware parser into an empty document
 * with no browsing context and the page's URL, so its declarative shadow roots are attached and
 * nothing in it runs or is built (#1894). The `<html>` element's own attributes are not kept
 * (nothing reads them).
 */
export function parse_page_document(html: VerifiedHtml): Document {
	// @why Chromium's Document.parseHTMLUnsafe drops comments, which are Svelte's hydration markers (test: apps/palaestra/e2e/router-dsd.spec.ts › a router navigation to a page with declarative shadow DOM: shadow roots live, the island hydrates)
	// @why createHTMLDocument's document has the URL about:blank, an empty DOMParser document the page's, which head node keys resolve against (test: packages/core/test/browser/nav-head-key-depth.test.ts › a navigation to a page at another depth keeps one head node for the same file)
	const doc = new DOMParser().parseFromString('', 'text/html');
	write_unsafe(doc.documentElement, doc.documentElement, html, false);
	if (import.meta.env.DEV && may_declare_closed_root(html))
		note_closed_roots(
			new DOMParser().parseFromString(html, 'text/html').documentElement,
			doc.documentElement
		);
	note_parsed(doc);
	return doc;
}

function write_unsafe(el: Element, root: ParentNode, html: VerifiedHtml, templated: boolean): void {
	const set_html_unsafe = (el as { setHTMLUnsafe?: (h: string) => void }).setHTMLUnsafe;
	const write = (into: Element, markup: string): void => {
		if (typeof set_html_unsafe === 'function') set_html_unsafe.call(into, markup);
		else into.innerHTML = markup;
	};
	// @why Firefox reads a <noscript> in an inert document's template content as raw text, Chromium and WebKit as markup, so the parse is asked which (test: packages/core/test/browser/noscript-parse.test.ts › a <noscript> in a closed declarative shadow root is text as written, in a page and in a region)
	const aside = noscript_text_aside(html, templated, () => {
		const probe = el.ownerDocument.createElement('template');
		write(probe, '<noscript>&lt;</noscript>');
		return probe.content.textContent !== '<';
	});
	write(el, aside ?? html);
	if (typeof set_html_unsafe !== 'function') attach_declarative_shadows(root);
	if (aside !== null) noscript_text_back(root);
}

const NOSCRIPT_OPEN = /<noscript/i;
const RAW_TEXT = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)$/;
// oxlint-disable-next-line ogygia/one-markup-walk -- the boot parses every region answer, and the tag walk would add 2 kB to it; test/noscript-spans-differential.test.ts pins this scan to the walk and to parse5
const TAG_NAME = /[a-z][^\t\n\f\r />]*/iy;
const SPACE = /[\t\n\f\r ]/;
const RAW_CLOSE: ReadonlyMap<string, RegExp> = /* @__PURE__ */ new Map(
	['style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'].map((name) => [
		name,
		new RegExp(`</${name}(?:[\\t\\n\\f\\r />]|$)`, 'gi')
	])
);

// @why a document with no browsing context parses with scripting off, so a `<noscript>` holds elements (and one in the head ends the head early), while the page's own parser reads its content as text; the parse is kept inert, so the text is set aside before it (test: packages/core/test/browser/noscript-parse.test.ts › a head <noscript> holding an element leaves the head as a full load does)
function noscript_text_aside(
	html: string,
	templated: boolean,
	reads_raw: () => boolean
): string | null {
	if (!NOSCRIPT_OPEN.test(html)) return null;
	const in_template: boolean[] = [];
	const spans = noscript_spans(html, in_template);
	if (spans.length === 0) return null;
	const out: string[] = [];
	let from = 0;
	let raw: boolean | undefined;
	for (let k = 0; k < spans.length; k += 4) {
		const [start, end, text_end, after] = spans.slice(k, k + 4);
		const text = html.slice(end, text_end);
		if (templated || in_template[k / 4]) {
			if ((raw ??= reads_raw())) continue;
			out.push(
				html.slice(from, end),
				text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\0', '\uFFFD'),
				'</noscript>'
			);
		} else
			out.push(
				html.slice(from, start),
				`<noscript ${OGYGIA_NOSCRIPT_TEXT}="${text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`,
				html.slice(start + 9, end),
				'</noscript>'
			);
		from = after;
	}
	out.push(html.slice(from));
	return out.join('');
}

export function noscript_spans(html: string, in_template?: boolean[]): number[] {
	const spans: number[] = [];
	const open: OpenNames = { names: [], kinds: [] };
	let i = html.indexOf('<');
	while (i !== -1) {
		const c = html.charCodeAt(i + 1);
		let next = i + 1;
		if (c === 33 && html.startsWith('<!--', i)) next = comment_end(html, i + 4);
		else if (c === 33 && in_foreign(open) && html.startsWith('<![CDATA[', i)) {
			const shut = html.indexOf(']]>', i + 9);
			next = shut === -1 ? html.length : shut + 3;
		} else if (c === 33 || c === 63) next = past(html, i + 2);
		else if (c === 47) {
			TAG_NAME.lastIndex = i + 2;
			if (TAG_NAME.test(html)) {
				next = tag_end(html, TAG_NAME.lastIndex);
				open_end(open, html.slice(i + 2, TAG_NAME.lastIndex).toLowerCase());
			} else next = past(html, i + 2);
		} else {
			TAG_NAME.lastIndex = i + 1;
			if (TAG_NAME.test(html)) {
				const name = html.slice(i + 1, TAG_NAME.lastIndex).toLowerCase();
				const shut = tag_close(html, TAG_NAME.lastIndex);
				const end = Math.abs(shut);
				next = end;
				const closed = shut < 0;
				if (open_start(open, name, closed, html, TAG_NAME.lastIndex, end) && RAW_TEXT.test(name)) {
					const close = raw_close(html, end, name);
					next = close === -1 ? html.length : tag_end(html, close + 2 + name.length);
					if (name === 'noscript') {
						spans.push(i, end, close === -1 ? html.length : close, next);
						in_template?.push(within(open, 'template'));
					}
				}
			}
		}
		i = next >= html.length ? -1 : html.indexOf('<', next);
	}
	return spans;
}

const HTML_NS = 0;
const SVG_NS = 1;
const MATH_NS = 2;
// @why svg foreignObject, desc and title, and an annotation-xml whose encoding is text/html or application/xhtml+xml, hold HTML; MathML mi, mo, mn, ms and mtext hold HTML but for mglyph and malignmark (test: test/browser/noscript-spans-engines.test.ts › noscript_spans finds the HTML <noscript> elements this engine builds, inside and around svg and math, with their text (#2523))
const HTML_POINT = 3;
const TEXT_POINT = 4;
const BREAKS_OUT =
	/^(?:b|big|blockquote|body|br|center|code|dd|div|dl|dt|em|embed|h[1-6]|head|hr|i|img|li|listing|menu|meta|nobr|ol|p|pre|ruby|s|small|span|strong|strike|sub|sup|table|tt|u|ul|var)$/;
const NO_CHILDREN =
	/^(?:area|base|basefont|bgsound|br|col|embed|frame|hr|image|img|input|keygen|link|meta|param|source|track|wbr|html|head|body)$/;
const ATTR =
	// oxlint-disable-next-line ogygia/one-markup-walk -- the boot parses every region answer, and the tag walk's attribute reader would add kilobytes to it; test/browser/noscript-spans-engines.test.ts pins this scan to Chromium, Firefox and WebKit
	/[\t\n\f\r /]*([^\t\n\f\r />][^\t\n\f\r />=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*("[^"]*"?|'[^']*'?|[^\t\n\f\r >]*))?/gy;

function attrs_some(
	html: string,
	from: number,
	to: number,
	test: (name: string, value: string) => boolean
): boolean {
	const tag = html.slice(from, to);
	ATTR.lastIndex = 0;
	for (let m = ATTR.exec(tag); m !== null && m[0] !== ''; m = ATTR.exec(tag))
		if (test(m[1].toLowerCase(), (m[2] ?? '').replace(/^["']|["']$/g, ''))) return true;
	return false;
}

interface OpenNames {
	names: string[];
	kinds: number[];
}

function within(o: OpenNames, name: string): boolean {
	for (let k = o.names.length - 1; k >= 0; k--)
		if (o.kinds[k] === HTML_NS && o.names[k] === name) return true;
	return false;
}

function in_foreign(o: OpenNames): boolean {
	const k = o.kinds[o.kinds.length - 1];
	return k !== undefined && k !== HTML_NS;
}

function open_start(
	o: OpenNames,
	name: string,
	closed: boolean,
	html: string,
	from: number,
	to: number
): boolean {
	const top = o.kinds.length - 1;
	const k = o.kinds[top];
	if (
		!(
			k === undefined ||
			k === HTML_NS ||
			k === HTML_POINT ||
			(k === TEXT_POINT && name !== 'mglyph' && name !== 'malignmark') ||
			(name === 'svg' && o.names[top] === 'annotation-xml')
		)
	) {
		if (
			!BREAKS_OUT.test(name) &&
			!(name === 'font' && attrs_some(html, from, to, (n) => /^(?:color|face|size)$/.test(n)))
		) {
			if (!closed) {
				let as = k;
				if (k === SVG_NS && /^(?:foreignobject|desc|title)$/.test(name)) as = HTML_POINT;
				else if (k !== SVG_NS) {
					if (/^(?:mi|mo|mn|ms|mtext)$/.test(name)) as = TEXT_POINT;
					else if (
						name === 'annotation-xml' &&
						attrs_some(
							html,
							from,
							to,
							(n, v) => n === 'encoding' && /^(?:text\/html|application\/xhtml\+xml)$/i.test(v)
						)
					)
						as = HTML_POINT;
					else as = MATH_NS;
				}
				o.names.push(name);
				o.kinds.push(as);
			}
			return false;
		}
		to_html(o);
	}
	let as = -1;
	if (name === 'svg') as = SVG_NS;
	else if (name === 'math') as = MATH_NS;
	else if (!NO_CHILDREN.test(name) && !RAW_TEXT.test(name)) as = HTML_NS;
	if (as !== -1 && !(closed && as !== HTML_NS)) {
		o.names.push(name);
		o.kinds.push(as);
	}
	return true;
}

function open_end(o: OpenNames, name: string): void {
	let k = o.kinds.length - 1;
	if (in_foreign(o)) {
		if (name === 'br' || name === 'p') to_html(o);
		else
			for (; k >= 0 && o.kinds[k] !== HTML_NS; k--)
				if (o.names[k] === name) {
					o.names.length = o.kinds.length = k;
					return;
				}
	}
	for (k = o.kinds.length - 1; k >= 0; k--) {
		const kind = o.kinds[k];
		if (kind === HTML_NS && o.names[k] === name) {
			o.names.length = o.kinds.length = k;
			return;
		}
		if (kind === HTML_POINT || kind === TEXT_POINT) return;
	}
}

function to_html(o: OpenNames): void {
	while (
		o.kinds.length > 0 &&
		(o.kinds[o.kinds.length - 1] === SVG_NS || o.kinds[o.kinds.length - 1] === MATH_NS)
	) {
		o.names.pop();
		o.kinds.pop();
	}
}

function past(html: string, from: number): number {
	const at = html.indexOf('>', from);
	return at === -1 ? html.length : at + 1;
}

function comment_end(html: string, from: number): number {
	if (html.startsWith('>', from)) return from + 1;
	if (html.startsWith('->', from)) return from + 2;
	for (let at = html.indexOf('--', from); at !== -1; at = html.indexOf('--', at + 1)) {
		if (html.startsWith('>', at + 2)) return at + 3;
		if (html.startsWith('!>', at + 2)) return at + 4;
	}
	return html.length;
}

function tag_end(html: string, from: number): number {
	return Math.abs(tag_close(html, from));
}

function is_space(c: number): boolean {
	return c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
}

function tag_close(html: string, from: number): number {
	const n = html.length;
	let at = from;
	let named = false;
	while (at < n) {
		const c = html.charCodeAt(at);
		if (c === 62) return at + 1;
		if (c === 47) {
			if (html.charCodeAt(at + 1) === 62) return -(at + 2);
			at++;
			named = false;
			continue;
		}
		if (is_space(c)) {
			at++;
			continue;
		}
		if (c === 61 && named) {
			at++;
			while (at < n && is_space(html.charCodeAt(at))) at++;
			const q = html.charCodeAt(at);
			if (q === 34 || q === 39) {
				const shut = html.indexOf(html.charAt(at), at + 1);
				if (shut === -1) return n;
				at = shut + 1;
			} else for (let v = q; at < n && v !== 62 && !is_space(v); v = html.charCodeAt(++at));
			named = false;
			continue;
		}
		at++;
		for (
			let v = html.charCodeAt(at);
			at < n && v !== 62 && v !== 47 && v !== 61 && !is_space(v);
			v = html.charCodeAt(++at)
		);
		named = true;
	}
	return n;
}

function raw_close(html: string, from: number, name: string): number {
	if (name === 'plaintext') return -1;
	if (name === 'script') return script_close(html, from);
	return raw_end(html, from, name);
}

function script_close(html: string, from: number): number {
	let i = from;
	for (;;) {
		const lt = html.indexOf('<', i);
		if (lt === -1) return -1;
		if (closes(html, lt, 'script')) return lt;
		if (!html.startsWith('<!--', lt)) {
			i = lt + 1;
			continue;
		}
		let j = lt + 2;
		let dash = html.indexOf('-->', j);
		for (;;) {
			if (dash !== -1 && dash < j) dash = html.indexOf('-->', j);
			const open = html.indexOf('<', j);
			if (open === -1 || (dash !== -1 && dash < open)) {
				if (dash === -1) return -1;
				i = dash + 3;
				break;
			}
			if (closes(html, open, 'script')) return open;
			const after = html.charCodeAt(open + 7);
			if (
				!(after === 47 || after === 62 || is_space(after)) ||
				html.slice(open + 1, open + 7).toLowerCase() !== 'script'
			) {
				j = open + 1;
				continue;
			}
			let k = open + 7;
			let back = -1;
			for (;;) {
				if (dash !== -1 && dash < k) dash = html.indexOf('-->', k);
				const d = dash;
				// oxlint-disable-next-line ogygia/one-markup-walk -- the script-data escape states of the tag walk's script_close, copied so the boot carries no walk; test/noscript-spans-differential.test.ts pins it
				const c = html.indexOf('</', k);
				if (d === -1 && c === -1) return -1;
				if (c !== -1 && (d === -1 || c < d)) {
					if (closes(html, c, 'script')) {
						j = c + 8;
						break;
					}
					k = c + 2;
					continue;
				}
				back = d + 3;
				break;
			}
			if (back !== -1) {
				i = back;
				break;
			}
		}
	}
}

function closes(html: string, at: number, name: string): boolean {
	const after = at + 2 + name.length;
	const c = html.charAt(after);
	return (
		html.startsWith('</', at) &&
		html.slice(at + 2, after).toLowerCase() === name &&
		(c === '' || c === '>' || c === '/' || SPACE.test(c))
	);
}

function raw_end(html: string, from: number, name: string): number {
	const close = RAW_CLOSE.get(name)!;
	close.lastIndex = from;
	const found = close.exec(html);
	return found === null ? -1 : found.index;
}

function noscript_text_back(root: ParentNode): void {
	for (const ns of root.querySelectorAll(`noscript[${OGYGIA_NOSCRIPT_TEXT}]`)) {
		ns.textContent = ns.getAttribute(OGYGIA_NOSCRIPT_TEXT);
		ns.removeAttribute(OGYGIA_NOSCRIPT_TEXT);
	}
}

/** An element's children replaced by `html`'s, parsed in its own document. */
export function set_inner_html(el: Element, html: VerifiedHtml): void {
	el.innerHTML = html;
}

/**
 * Region / SSR HTML into a fragment. Every parse site shares it: `region_fragment` (a fetched hole /
 * live tick / held region), `repair_if_drifted` (the server copy an island hydrates against), and
 * anything added later. Having ONE parser is the point — a second, DSD-unaware one would silently
 * drift (see below).
 *
 * `<template shadowrootmode>` (declarative shadow DOM — a web STANDARD, nothing library-specific) turns
 * into a real shadow root ONLY when a DSD-aware parser reads it. `Element.setHTMLUnsafe()` is that
 * parser — the very algorithm the document uses on first load — so a server-painted region body arrives
 * with its shadow roots live, exactly as the initial page paints. `createContextualFragment` /
 * `innerHTML` / `DOMParser` are all DSD-UNAWARE by spec: they leave the `<template>` inert, so any host
 * that renders its box from inside its shadow paints at 0 height until its own runtime upgrades it (the
 * swap-then-blank-then-paint flicker). "Unsafe" means only "no sanitizer"; a region body is our own
 * signed, same-origin SSR (HOLE-TRUST), so it is exactly as trusted as the page itself.
 *
 * INERT BY CONSTRUCTION (#382). The parse runs in a document with no browsing context (one per
 * runtime, made on first use): it has no custom element registry, so nothing in the answer is built
 * by a component's constructor before the restore (./restore.ts) puts it in shape, in any engine.
 * A page-owned `<template>` was inert by a browser detail only: Firefox 159 (scoped registries)
 * builds custom elements while one parses with `setHTMLUnsafe`, so a host had its constructor's
 * root before the restore reached it. Attaching a declarative shadow root is a parse step, not an
 * upgrade: it still happens here. The fragment's nodes belong to that document until they are
 * inserted (insertion adopts them; they upgrade at connect, constructor then `connectedCallback`,
 * a declarative root kept). `repair_if_drifted` needs this too: the server copy stays inert, and its
 * light-DOM sequence is DSD-consistent with a live region whose hosts already carry shadow roots.
 *
 * (`Document.parseHTMLUnsafe` would also parse without a registry, but makes a whole document per
 * call; one shared document and its template is the cheaper of the two.)
 *
 * In dev and e2e every parse is checked (`rule_parse_upgraded`, ./rules.ts): nothing built.
 */
export function parse_region_html(html: VerifiedHtml): DocumentFragment {
	const tpl = inert_document().createElement('template');
	write_unsafe(tpl, tpl.content, html, true);
	if (import.meta.env.DEV && may_declare_closed_root(html)) {
		const inert_tpl = inert_document().createElement('template');
		inert_tpl.innerHTML = html;
		note_closed_roots(inert_tpl.content, tpl.content);
	}
	note_parsed(tpl.content);
	return tpl.content;
}

let inert: Document | null = null;
function inert_document(): Document {
	return (inert ??=
		typeof document.implementation?.createHTMLDocument === 'function'
			? document.implementation.createHTMLDocument('')
			: document);
}

/** The spec's declarative-shadow-DOM attach step, for engines that render DSD on first parse but predate
 *  `setHTMLUnsafe`. Recurse into each shadow we attach: `querySelectorAll` stops at shadow boundaries,
 *  and a `<template shadowrootmode>` can nest inside another. First template per host wins (a host already
 *  carrying a shadow root is left as is). */
export function attach_declarative_shadows(root: ParentNode): void {
	for (const node of Array.from(root.querySelectorAll('template[shadowrootmode]'))) {
		const tpl = node as HTMLTemplateElement;
		const host = tpl.parentElement;
		tpl.remove();
		if (!host || host.shadowRoot) continue;
		const shadow = host.attachShadow({
			mode: tpl.getAttribute('shadowrootmode') === 'closed' ? 'closed' : 'open',
			delegatesFocus: tpl.hasAttribute('shadowrootdelegatesfocus')
		});
		shadow.append(tpl.content);
		attach_declarative_shadows(shadow);
	}
}

const SHOW_ELEMENT = 1;

/**
 * Shadow roots attached while the markup sat in an inert document — a declarative shadow root the
 * parse above attached, a restored one — get no custom element registry in a browser with scoped
 * registries, and keep none once inserted: nothing inside them upgrades (an element that calls
 * `attachInternals` in its constructor throws). Give each the page's registry, right after the
 * insertion. A browser without scoped registries never nulls it (and has no `initialize`): a no-op.
 */
export function init_shadow_registries(under: Node): void {
	const ce = customElements as CustomElementRegistry & { initialize?: (root: Node) => void };
	if (typeof ce.initialize !== 'function') return;
	const scopes: Node[] = [under];
	for (let q = 0; q < scopes.length; q++) {
		const walk = document.createTreeWalker(scopes[q], SHOW_ELEMENT);
		for (let n = walk.nextNode(); n; n = walk.nextNode()) {
			const sr = (n as Element).shadowRoot as
				| (ShadowRoot & { customElementRegistry?: unknown })
				| null;
			if (!sr) continue;
			if (sr.customElementRegistry === null) ce.initialize(sr);
			scopes.push(sr);
		}
	}
}

import { OGYGIA_NOSCRIPT_TEXT } from '../wire-markup.ts';

const RAW_TEXT = /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)$/;
// oxlint-disable-next-line ogygia/one-markup-walk -- the boot parses every region answer, and the tag walk would add 2 kB to it; test/noscript-spans-differential.test.ts pins this scan to the walk and to parse5
const TAG_NAME = /[a-z][^\t\n\f\r />]*/iy;
const SPACE = /[\t\n\f\r ]/;
const RAW_CLOSE: ReadonlyMap<string, RegExp> = /* @__PURE__ */ new Map(
	['style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript'].map((name) => [
		name,
		new RegExp(`</${name}[\\t\\n\\f\\r />]`, 'gi')
	])
);
const NOSCRIPT_IN = /<noscript/gi;
const SHADOW_ROOT = /shadowrootmode/i;
const XHTML = 'http://www.w3.org/1999/xhtml';
const FIELDS = 6;
const SVG_HTML = /^(?:foreignobject|desc|title)$/;
const MATH_HTML = /^(?:mi|mo|mn|ms|mtext)$/;
const MATH_IN_TEXT = /^(?:mglyph|malignmark)$/;
const HTML_ENCODING = /^(?:text\/html|application\/xhtml\+xml)$/i;
const ATTR =
	// oxlint-disable-next-line ogygia/one-markup-walk -- reads one attribute of a start tag the scan already found, as the tag walk reads it; the walk would add 2 kB to the boot; test/browser/noscript-parse.test.ts pins it to a full load
	/[\t\n\f\r /]*([^\t\n\f\r />][^\t\n\f\r />=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r >]*)))?/y;
const MATH_NS = 'http://www.w3.org/1998/Math/MathML';
const HTML_KIND = 0;
const SVG_KIND = 1;
const MATH_KIND = 2;
const PASSES = 6;
const NO_TAGS: ReadonlySet<number> = /* @__PURE__ */ new Set();
const PLAIN: Reading = { markup: NO_TAGS, raw: NO_TAGS, foreign: [] };

/**
 * How {@link raw_tags} reads each raw text tag: those starting at `markup` as markup, at `raw` as
 * text, and any other inside a `foreign` span (start, end and 1 for svg or 2 for math, in order,
 * apart) as markup, unless a tag that holds HTML there is open in it and no svg or math inside that,
 * or, with `whole`, even then.
 */
export type Reading = {
	markup: ReadonlySet<number>;
	raw: ReadonlySet<number>;
	foreign: readonly number[];
	whole?: boolean;
};

/** The attribute a scan marks the tags it asks the parse about with: a name `html` never holds, so an author's own attribute is never taken for it. */
export function noscript_text_mark(html: string): string {
	const low = html.toLowerCase();
	let mark = OGYGIA_NOSCRIPT_TEXT;
	for (let n = 1; low.includes(mark); n++) mark = `${OGYGIA_NOSCRIPT_TEXT}-${n}`;
	return mark;
}

/**
 * The raw text start tags of `html`, six numbers each: where the tag starts, where its name ends,
 * where it ends, where its text ends (-1 for one read as markup), where the scan goes on, and 1
 * for a `<noscript>`. `read` says which are read as markup; all others as HTML reads them. Every
 * `<noscript>` is listed; another raw text tag only when it is read as markup or its text holds a
 * `<noscript>`. Where the first `<body>` tag outside a `<template>` starts goes into `body`.
 */
export function raw_tags(html: string, read: Reading = PLAIN, body?: number[]): number[] {
	const tags: number[] = [];
	const spans = read.foreign;
	let span = 0;
	const names: string[] = [];
	const kinds: number[] = [];
	let templates = 0;
	let fresh_top = false;
	let i = html.indexOf('<');
	while (i !== -1) {
		while (span < spans.length && spans[span + 1] <= i) {
			span += 3;
			names.length = 0;
			kinds.length = 0;
		}
		const inside = span < spans.length && spans[span] <= i;
		const kind = inside ? (kinds.at(-1) ?? spans[span + 2]) : HTML_KIND;
		const named = inside || body?.length === 0;
		const c = html.charCodeAt(i + 1);
		let next = i + 1;
		if (c === 33 && html.startsWith('<!--', i)) next = comment_end(html, i + 4);
		else if (c === 33 || c === 63) next = past(html, i + 2);
		else if (c === 47) {
			TAG_NAME.lastIndex = i + 2;
			if (TAG_NAME.test(html)) {
				next = tag_end(html, TAG_NAME.lastIndex);
				const name = named ? html.slice(i + 2, TAG_NAME.lastIndex).toLowerCase() : '';
				if (name === 'template' && templates > 0) templates--;
				let open = names.lastIndexOf(name);
				if (kind === HTML_KIND && open !== names.length - 1) open = -1;
				if (inside && open !== -1) {
					names.length = open;
					kinds.length = open;
				}
				fresh_top = false;
			} else next = past(html, i + 2);
		} else {
			TAG_NAME.lastIndex = i + 1;
			if (TAG_NAME.test(html)) {
				const name_end = TAG_NAME.lastIndex;
				const name = html.slice(i + 1, name_end).toLowerCase();
				const shut = tag_close(html, name_end);
				const end = Math.abs(shut);
				next = end;
				if (name === 'template') templates++;
				if (name === 'body' && templates === 0 && body?.length === 0) body.push(i);
				if (end <= html.length && RAW_TEXT.test(name)) {
					const noscript = name === 'noscript' ? 1 : 0;
					if (
						read.markup.has(i) ||
						((kind !== HTML_KIND || (inside && read.whole === true)) && !read.raw.has(i))
					)
						tags.push(i, name_end, end, -1, end, noscript);
					else {
						const close = raw_close(html, end, name);
						const text_end = close === -1 ? html.length : close;
						next = close === -1 ? html.length : tag_end(html, close + 2 + name.length);
						NOSCRIPT_IN.lastIndex = end;
						if (noscript === 1 || (NOSCRIPT_IN.exec(html)?.index ?? text_end) < text_end)
							tags.push(i, name_end, end, text_end, next, noscript);
					}
				}
				if (inside && shut > 0) {
					let into = -1;
					if (kind === SVG_KIND && SVG_HTML.test(name)) into = HTML_KIND;
					else if (kind === MATH_KIND && MATH_HTML.test(name)) into = HTML_KIND;
					else if (kind === MATH_KIND && name === 'annotation-xml')
						into = HTML_ENCODING.test(attr(html, name_end, end, 'encoding')) ? HTML_KIND : -1;
					else if (kind === HTML_KIND && name === 'svg') into = SVG_KIND;
					else if (kind === HTML_KIND && name === 'math') into = MATH_KIND;
					else if (fresh_top && MATH_IN_TEXT.test(name) && MATH_HTML.test(names.at(-1)!))
						into = MATH_KIND;
					fresh_top = into !== -1;
					if (into !== -1) {
						names.push(name);
						kinds.push(into);
					}
				} else fresh_top = false;
			}
		}
		i = next >= html.length ? -1 : html.indexOf('<', next);
	}
	return tags;
}

/** How {@link noscript_marked} writes each tag, by its place in the tags (or, for `heads`, where it starts). */
export type NoscriptMarking = {
	/** where the `<noscript>`s read as text that stay `<noscript>`s start: those a head holds */
	heads?: ReadonlySet<number>;
	/** the places left as written */
	skip?: ReadonlySet<number>;
	/** the places inside a closed declarative shadow root: given, only the other `<noscript>`s read as text are marked, and these carry their text inline, as `reads_raw` says a template reads it */
	sealed?: ReadonlySet<number>;
	/** given, the `sealed` places carry their mark too, so a parse shows which it left reachable */
	probe?: boolean;
	reads_raw?: () => boolean;
	/** where the page is left as text: the tags before it are written as usual, and all after it with every `&` and `<` escaped, so it can build nothing in any namespace */
	cut?: number;
	/** each emptied `<noscript>` holds a comment naming its mark, so a parse that reads the tag as no tag at all leaves that name in its text, comments or attributes */
	trace?: boolean;
};

/**
 * `html` with each tag of `tags` marked with its place there, and each `<noscript>` read as text
 * emptied, so the parse can neither take that text for markup nor end a head on it. Outside a
 * head, such a `<noscript>` is written as a `<noembed>`, which the tree builder places as it
 * places a `<noscript>` with scripting on.
 */
export function noscript_marked(
	html: string,
	tags: readonly number[],
	mark: string,
	how: NoscriptMarking = {}
): string {
	const out: string[] = [];
	let from = 0;
	let raw: boolean | undefined;
	for (let t = 0; t < tags.length; t += FIELDS) {
		const k = t / FIELDS;
		if (how.skip?.has(k) === true) continue;
		const start = tags[t];
		const end = tags[t + 2];
		const text = tags[t + 3] !== -1 && tags[t + 5] === 1;
		if (how.sealed !== undefined && !(text && !how.sealed.has(k))) {
			const marked = text && how.probe === true;
			if (!text || (raw ??= how.reads_raw!())) {
				if (!marked) continue;
				out.push(html.slice(from, tags[t + 1]), ` ${mark}="${k}"`);
				from = tags[t + 1];
				continue;
			}
			out.push(
				html.slice(from, marked ? tags[t + 1] : end),
				marked ? ` ${mark}="${k}"${html.slice(tags[t + 1], end)}` : '',
				html
					.slice(end, tags[t + 3])
					.replaceAll('&', '&amp;')
					.replaceAll('<', '&lt;')
					.replaceAll('\0', '�'),
				'</noscript>'
			);
		} else if (!text) {
			out.push(html.slice(from, tags[t + 1]), ` ${mark}="${k}"`);
			from = tags[t + 1];
			continue;
		} else {
			const name = how.heads?.has(start) === true ? 'noscript' : 'noembed';
			out.push(
				html.slice(from, start),
				`<${name} ${mark}="${k}"`,
				html.slice(tags[t + 1], end),
				how.trace === true ? `<!--${mark}="${k}"--></${name}>` : `</${name}>`
			);
		}
		from = tags[t + 4];
	}
	if (how.cut === undefined) out.push(html.slice(from));
	else
		out.push(
			html.slice(from, how.cut),
			html.slice(how.cut).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
		);
	return out.join('');
}

/** `spans` (start, end and kind each, in order, apart) with each of `fresh` (the same, in order) added; a span that meets another joins it. */
export function merge_spans(spans: readonly number[], fresh: readonly number[]): number[] {
	const out: number[] = [];
	for (let a = 0, b = 0; a < spans.length || b < fresh.length;) {
		const from_spans = b >= fresh.length || (a < spans.length && spans[a] <= fresh[b]);
		const src = from_spans ? spans : fresh;
		const at = from_spans ? a : b;
		if (from_spans) a += 3;
		else b += 3;
		const last = out.length - 2;
		if (out.length > 0 && src[at] <= out[last]) out[last] = Math.max(out[last], src[at + 1]);
		else out.push(src[at], src[at + 1], src[at + 2]);
	}
	return out;
}

function find_marked(
	root: ParentNode,
	mark: string,
	found: Element[],
	sealed: Set<number>,
	in_closed: boolean,
	roots: boolean
): void {
	for (const el of root.querySelectorAll(`[${mark}]`)) {
		const k = Number(el.getAttribute(mark));
		found[k] = el;
		if (in_closed) sealed.add(k);
	}
	// @why a closed declarative shadow root cannot be reached once the parse attaches it, and one attached by hand is not declarative, so a component's own attachShadow on its host would throw (test: packages/core/test/browser/noscript-parse.test.ts › a <noscript> in a closed declarative shadow root is text as written, in a page and in a region)
	for (const tpl of root.querySelectorAll('template'))
		if ('content' in tpl)
			find_marked(
				tpl.content as DocumentFragment,
				mark,
				found,
				sealed,
				in_closed || tpl.getAttribute('shadowrootmode')?.toLowerCase() === 'closed',
				roots
			);
	if (roots)
		for (const host of root.querySelectorAll('*'))
			if (host.shadowRoot) find_marked(host.shadowRoot, mark, found, sealed, false, roots);
}

function unattached_closed(root: ParentNode): boolean {
	for (const tpl of root.querySelectorAll('template')) {
		if (!('content' in tpl)) continue;
		if (tpl.getAttribute('shadowrootmode')?.toLowerCase() === 'closed') return true;
		if (unattached_closed(tpl.content as DocumentFragment)) return true;
	}
	for (const host of root.querySelectorAll('*'))
		if (host.shadowRoot && unattached_closed(host.shadowRoot)) return true;
	return false;
}

function marks_left_as_text(
	root: Node,
	mark: string,
	ks: ReadonlySet<number>,
	out: Set<number>
): void {
	const walk = (root.ownerDocument ?? (root as Document)).createTreeWalker(root, 0x85);
	const look = (data: string): void => {
		for (let at = data.indexOf(`${mark}="`); at !== -1; at = data.indexOf(`${mark}="`, at + 1)) {
			const k = Number.parseInt(data.slice(at + mark.length + 2), 10);
			if (ks.has(k)) out.add(k);
		}
	};
	for (let node: Node | null = walk.currentNode; node !== null; node = walk.nextNode()) {
		if (node.nodeType === 3 || node.nodeType === 8) look((node as CharacterData).data);
		if (node.nodeType !== 1) continue;
		for (const attr of Array.from((node as Element).attributes)) look(attr.value);
		if ((node as Element).localName === 'template' && 'content' in node)
			marks_left_as_text(node.content as DocumentFragment, mark, ks, out);
	}
}

const READS_RAW = /* @__PURE__ */ new WeakMap<Document, boolean>();

function reads_raw(el: Element, write: (into: Element, markup: string) => void): boolean {
	// @why Firefox reads a <noscript> in an inert document's template content as raw text, Chromium and WebKit as markup, so the parse is asked which (test: packages/core/test/browser/noscript-parse.test.ts › a <noscript> in a closed declarative shadow root is text as written, in a page and in a region)
	const doc = el.ownerDocument;
	let raw = READS_RAW.get(doc);
	if (raw === undefined) {
		const probe = doc.createElement('template');
		write(probe, '<noscript>&lt;</noscript>');
		READS_RAW.set(doc, (raw = probe.content.textContent !== '<'));
	}
	return raw;
}

/**
 * Writes `html` into `el` as a full load reads it with scripting on, though the parse runs with
 * scripting off: each `<noscript>` the parse builds as HTML holds its text as written, where a
 * full load puts it. `write` is the parse that stays; `write_inert` one that attaches no shadow
 * root, so a scan can see into every template. False when the answers never settled, and what was
 * left reads as text.
 */
export function write_noscript_text(
	el: Element,
	root: ParentNode,
	html: string,
	write: (into: Element, markup: string) => void,
	write_inert: (into: Element, markup: string) => void,
	passes: number = PASSES
): boolean {
	// @why a document with no browsing context parses with scripting off, so a `<noscript>` holds elements (and one in the head ends the head early), while the page's own parser reads its content as text (test: packages/core/test/browser/noscript-parse.test.ts › a head <noscript> holding an element leaves the head as a full load does)
	// @why whether a `<noscript>` is HTML or svg/math rests on the whole tree builder (scopes, forms, tables, lists), so the parse itself is asked about each one (test: packages/core/test/browser/noscript-parse.test.ts › the tree builder decides where each <noscript> is HTML, so the parse builds the tree a full load builds, in a page and a region)
	// @why with scripting off a `<noscript>` reopens the formatting elements a `</p>` left open, with scripting on it does not, as a `<noembed>` does not (test: packages/core/test/browser/noscript-parse.test.ts › the tree builder decides where each <noscript> is HTML, so the parse builds the tree a full load builds, in a page and a region)
	const mark = noscript_text_mark(html);
	const shadows = SHADOW_ROOT.test(html);
	const read = { markup: new Set<number>(), raw: new Set<number>(), foreign: [] as number[] };
	const body: number[] = [];
	let tags = raw_tags(html, read, body);
	const heads = new Set<number>();
	if (el.localName !== 'template')
		for (let t = 0; t < tags.length && tags[t] < (body[0] ?? html.length); t += FIELDS)
			heads.add(tags[t]);
	let found: Element[] = [];
	let cut: number | undefined;
	const sealed = new Set<number>();
	const judge = (): void => {
		(shadows ? write_inert : write)(el, noscript_marked(html, tags, mark, { heads, cut }));
		found = [];
		sealed.clear();
		find_marked(root, mark, found, sealed, false, false);
	};
	let settled = true;
	for (let last = -1, pass = 1; ; pass++) {
		judge();
		const wrong: number[] = [];
		const fresh: number[] = [];
		const dropped: number[] = [];
		for (let t = 0; t < tags.length; t += FIELDS) {
			const at = found[t / FIELDS];
			const read_html = at?.namespaceURI === XHTML;
			const text = tags[t + 3] !== -1;
			const left_head =
				read_html && text && heads.has(tags[t]) && at.parentElement?.localName !== 'head';
			if (read_html === text && !left_head) continue;
			wrong.push(tags[t]);
			if (left_head) heads.delete(tags[t]);
			else if (read_html) {
				read.markup.delete(tags[t]);
				read.raw.add(tags[t]);
			} else {
				if (at === undefined) dropped.push(tags[t]);
				read.markup.add(tags[t]);
				read.raw.delete(tags[t]);
				fresh.push(tags[t + 2], tags[t + 3], at?.namespaceURI === MATH_NS ? MATH_KIND : SVG_KIND);
			}
		}
		if (wrong.length === 0) break;
		read.foreign = merge_spans(read.foreign, fresh);
		// @why a later tag can take back what an earlier one built (a <frameset> drops the body and every <noscript> in it), so an answer can flip each pass; then a tag the parse dropped takes the text reading, a scripted load's (test: packages/core/test/browser/noscript-parse.test.ts › a page whose <frameset> takes the body, a <noscript> with it, parses as a full load does)
		const stuck = wrong[0] <= last;
		if (stuck || pass === passes) {
			settled = stuck;
			for (const at of dropped) {
				read.markup.delete(at);
				read.raw.add(at);
			}
			let whole = false;
			for (let moved = true, left = passes; moved; left--) {
				tags = raw_tags(html, read);
				judge();
				moved = false;
				const grown: number[] = [];
				for (let t = 0; t < tags.length; t += FIELDS) {
					const at = found[t / FIELDS];
					if (tags[t + 3] === -1 || at === undefined || at.namespaceURI === XHTML) continue;
					read.raw.delete(tags[t]);
					read.markup.add(tags[t]);
					grown.push(tags[t + 2], tags[t + 3], at.namespaceURI === MATH_NS ? MATH_KIND : SVG_KIND);
					moved = true;
				}
				read.foreign = merge_spans(read.foreign, grown);
				if (moved && left <= 1) {
					whole = true;
					break;
				}
			}
			for (let check = 0; ; check++) {
				if (check > 0 || whole) {
					if (check === 2) {
						let keep = 0;
						while (keep < tags.length && tags[keep] < cut!) keep += FIELDS;
						tags = tags.slice(0, keep);
					} else tags = raw_tags(html, whole ? { ...read, whole } : read);
					judge();
				}
				if (check === 2) break;
				cut = undefined;
				const unbuilt = new Set<number>();
				for (let t = 0; t < tags.length; t += FIELDS) {
					const at = found[t / FIELDS];
					const text = tags[t + 3] !== -1;
					if (at === undefined && text) unbuilt.add(t / FIELDS);
					if (at === undefined || text === (at.namespaceURI === XHTML)) continue;
					cut ??= tags[t];
					if (text) continue;
					read.markup.delete(tags[t]);
					read.raw.add(tags[t]);
				}
				if (unbuilt.size > 0) {
					// @why a tag the scan read as a tag can sit where the parse reads no tag (in CDATA, a comment, an attribute, raw text), and emptying it then lets the bytes after it build; a <frameset> that drops the body drops its tags with it, and those leave no trace (test: packages/core/test/browser/noscript-parse.test.ts › a page whose <frameset> takes the body, a <noscript> with it, parses as a full load does)
					(shadows ? write_inert : write)(
						el,
						noscript_marked(html, tags, mark, { heads, trace: true })
					);
					const misread = new Set<number>();
					marks_left_as_text(root as Node, mark, unbuilt, misread);
					for (const k of misread) cut = Math.min(cut ?? Infinity, tags[k * FIELDS]);
					if (cut === undefined) judge();
				}
				if (cut === undefined) break;
				if (check === 1) settled = false;
				else cut = undefined;
			}
			break;
		}
		last = wrong[0];
		tags = raw_tags(html, read);
	}
	const skip = new Set<number>();
	for (let t = 0; t < tags.length; t += FIELDS)
		if (found[t / FIELDS] === undefined && (tags[t + 3] === -1 || tags[t + 5] !== 1))
			skip.add(t / FIELDS);
	if (shadows || skip.size > 0) {
		const how: NoscriptMarking = {
			heads,
			skip,
			sealed: shadows ? sealed : undefined,
			reads_raw: () => reads_raw(el, write),
			cut
		};
		write(el, noscript_marked(html, tags, mark, how));
		found = [];
		find_marked(root, mark, found, new Set(), false, shadows);
		// @why a closed-mode template becomes a root only on a host that can take one (never an <li>, never a host that already has a root), so the parse says which stayed reachable (test: packages/core/test/browser/noscript-parse.test.ts › a closed-mode template that never becomes a root reopens no formatting a full load leaves closed, in a page and a region)
		if (sealed.size > 0 && unattached_closed(root)) {
			write(el, noscript_marked(html, tags, mark, { ...how, probe: true }));
			found = [];
			find_marked(root, mark, found, new Set(), false, true);
			for (const k of sealed) if (found[k] !== undefined) sealed.delete(k);
			write(el, noscript_marked(html, tags, mark, how));
			found = [];
			find_marked(root, mark, found, new Set(), false, true);
		}
	}
	for (let t = 0; t < tags.length; t += FIELDS) {
		let at = found[t / FIELDS];
		if (at === undefined) continue;
		at.removeAttribute(mark);
		if (tags[t + 3] === -1 || tags[t + 5] !== 1 || at.namespaceURI !== XHTML) continue;
		const text = html
			.slice(tags[t + 2], tags[t + 3])
			.replace(/\r\n?/g, '\n')
			.replaceAll('\0', '�');
		if (!heads.has(tags[t])) {
			const ns = at.ownerDocument.createElement('noscript');
			for (const attr of Array.from(at.attributes))
				ns.setAttributeNode(at.removeAttributeNode(attr));
			at.replaceWith(ns);
			at = ns;
		}
		at.textContent = text;
	}
	return settled;
}

function attr(html: string, from: number, to: number, name: string): string {
	ATTR.lastIndex = from;
	for (let m = ATTR.exec(html); m !== null && ATTR.lastIndex <= to; m = ATTR.exec(html))
		if (m[1].toLowerCase() === name) return m[2] ?? m[3] ?? m[4] ?? '';
	return '';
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
				if (shut === -1) return n + 1;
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
	return n + 1;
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

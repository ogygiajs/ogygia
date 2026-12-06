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

/** The attribute a scan sets a `<noscript>`'s text aside in: a name `html` never holds, so an author's own attribute is never taken for it. */
export function noscript_text_mark(html: string): string {
	let mark = OGYGIA_NOSCRIPT_TEXT;
	for (let n = 1; new RegExp(mark, 'i').test(html); n++) mark = `${OGYGIA_NOSCRIPT_TEXT}-${n}`;
	return mark;
}

const READS_RAW = /* @__PURE__ */ new WeakMap<Document, boolean>();

// @why a document with no browsing context parses with scripting off, so a `<noscript>` holds elements (and one in the head ends the head early), while the page's own parser reads its content as text; the parse is kept inert, so the text is set aside before it (test: packages/core/test/browser/noscript-parse.test.ts › a head <noscript> holding an element leaves the head as a full load does)
export function noscript_text_aside(
	html: string,
	templated: boolean,
	reads_raw: () => boolean,
	mark: string
): string | null {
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
				`<noscript ${mark}="${text.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`,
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
	const open = new OpenNames();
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
const SCOPE_EDGE = /^(?:applet|caption|html|table|td|th|marquee|object|template)$/;
const SPECIAL =
	/^(?:address|applet|area|article|aside|base|basefont|bgsound|blockquote|body|br|button|caption|center|col|colgroup|dd|details|dir|div|dl|dt|embed|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hgroup|hr|html|iframe|img|input|keygen|li|link|listing|main|marquee|menu|meta|nav|noembed|noframes|noscript|object|ol|p|param|plaintext|pre|script|search|section|select|source|style|summary|table|tbody|td|template|textarea|tfoot|th|thead|title|tr|track|ul|wbr|xmp)$/;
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

class OpenNames {
	readonly names: string[] = [];
	readonly kinds: number[] = [];
	readonly #any = new Map<string, number[]>();
	readonly #html = new Map<string, number[]>();
	readonly #htmls: number[] = [];
	readonly #edges: number[] = [];
	readonly #specials: number[] = [];

	push(name: string, kind: number): void {
		const at = this.names.length;
		this.names.push(name);
		this.kinds.push(kind);
		at_of(this.#any, name).push(at);
		if (kind === HTML_NS) {
			at_of(this.#html, name).push(at);
			this.#htmls.push(at);
		}
		const edge =
			kind === HTML_NS
				? SCOPE_EDGE.test(name)
				: kind === HTML_POINT || kind === TEXT_POINT || name === 'annotation-xml';
		if (edge) this.#edges.push(at);
		if (edge || (kind === HTML_NS && SPECIAL.test(name))) this.#specials.push(at);
	}

	pop(): void {
		const name = this.names.pop();
		const kind = this.kinds.pop();
		if (name === undefined) return;
		this.#any.get(name)!.pop();
		if (kind === HTML_NS) {
			this.#html.get(name)!.pop();
			this.#htmls.pop();
		}
		const at = this.names.length;
		if (this.#edges.at(-1) === at) this.#edges.pop();
		if (this.#specials.at(-1) === at) this.#specials.pop();
	}

	cut(k: number): void {
		while (this.names.length > k) this.pop();
	}

	last(name: string, html: boolean): number {
		return (html ? this.#html : this.#any).get(name)?.at(-1) ?? -1;
	}

	get last_html(): number {
		return this.#htmls.at(-1) ?? -1;
	}

	get last_edge(): number {
		return this.#edges.at(-1) ?? -1;
	}

	get last_special(): number {
		return this.#specials.at(-1) ?? -1;
	}
}

function at_of(by: Map<string, number[]>, name: string): number[] {
	let list = by.get(name);
	if (list === undefined) by.set(name, (list = []));
	return list;
}

function within(o: OpenNames, name: string): boolean {
	return o.last(name, true) !== -1;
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
				o.push(name, as);
			}
			return false;
		}
		to_html(o);
	}
	let as = -1;
	if (name === 'svg') as = SVG_NS;
	else if (name === 'math') as = MATH_NS;
	else if (!NO_CHILDREN.test(name) && !RAW_TEXT.test(name)) as = HTML_NS;
	if (as !== -1 && !(closed && as !== HTML_NS)) o.push(name, as);
	return true;
}

function open_end(o: OpenNames, name: string): void {
	if (in_foreign(o)) {
		if (name === 'br' || name === 'p') to_html(o);
		else {
			const at = o.last(name, false);
			if (at > o.last_html) {
				o.cut(at);
				return;
			}
		}
	}
	const at = o.last(name, true);
	// @why the end tag of a special element closes it only when no scope edge stands between, any other end tag only when no special element does, and `</template>` closes its template whatever is open (test: packages/core/test/browser/noscript-parse.test.ts › an end tag that a scope edge or a special element keeps from closing leaves the svg open, so a <noscript> after it is the svg’s, as a full load reads it, in a page and a region)
	let stop = -1;
	if (name !== 'template') stop = SPECIAL.test(name) ? o.last_edge : o.last_special;
	if (at !== -1 && at > stop) o.cut(at);
}

function to_html(o: OpenNames): void {
	while (
		o.kinds.length > 0 &&
		(o.kinds[o.kinds.length - 1] === SVG_NS || o.kinds[o.kinds.length - 1] === MATH_NS)
	)
		o.pop();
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

function noscript_text_back(root: ParentNode, mark: string): void {
	for (const ns of root.querySelectorAll(`noscript[${mark}]`)) {
		ns.textContent = ns.getAttribute(mark);
		ns.removeAttribute(mark);
	}
}

export function write_noscript_text(
	el: Element,
	root: ParentNode,
	html: string,
	templated: boolean,
	write: (into: Element, markup: string) => void
): void {
	// @why Firefox reads a <noscript> in an inert document's template content as raw text, Chromium and WebKit as markup, so the parse is asked which (test: packages/core/test/browser/noscript-parse.test.ts › a <noscript> in a closed declarative shadow root is text as written, in a page and in a region)
	const mark = noscript_text_mark(html);
	const aside = noscript_text_aside(
		html,
		templated,
		() => {
			const doc = el.ownerDocument;
			let raw = READS_RAW.get(doc);
			if (raw === undefined) {
				const probe = doc.createElement('template');
				write(probe, '<noscript>&lt;</noscript>');
				READS_RAW.set(doc, (raw = probe.content.textContent !== '<'));
			}
			return raw;
		},
		mark
	);
	write(el, aside ?? html);
	if (aside !== null) noscript_text_back(root, mark);
}

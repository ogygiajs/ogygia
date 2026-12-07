/**
 * REVERSIBLE TRANSFORMS — an app's server transform (a web-component server render, say) may reshape
 * the markup ogygia hands it, Svelte-owned markup included, and ogygia puts back what hydration needs.
 *
 * The one rule this rests on, vendor-neutral: **a custom element's server render may move its light
 * DOM children** (a scoped render emulates slots by moving them into its rendered tree). So:
 *
 *   1. MARK, before the transform: every custom element gets an id (`og-h="K"` when ogygia will restore
 *      it — in Svelte-owned markup, above Svelte-owned markup, or anywhere in a hole / lake answer;
 *      `og-u="K"` otherwise), and each of its children a tag (`og-c="K.i"` on an element, a
 *      `<!--og-c K.i t|c-->` comment before a text or comment node). Text a trimmer could change,
 *      deeper inside a restored host's children, gets `<!--og-t K.n-->`.
 *   2. The app's transform runs. On an `og-h` host it renders the plan: its slot positions as real
 *      `<slot>` wrappers, `og-shadow="key …"` (the sheets for the host's shadow root), `og-keep="attr …"`.
 *   3. SETTLE, after it: hosts without a plan (no `og-shadow`) lose every mark and are left as the
 *      transform wrote them; a planned host keeps its marks plus what the restorer needs to put the
 *      children back exactly (`og-r`: the attributes to reset; the original text of a trimmed or
 *      dropped text node). Start tags the HTML parser would restructure (an `<a>` in an `<a>`, a block
 *      in a `<p>`, …) where the render introduced the tag or the element it would close become
 *      `<og-as tag="…">` stand-ins. `data-og-head` assets move into `<head>` (a document), deduped.
 *
 * The browser half (./restore.ts) attaches each planned host's shadow root, moves the rendered
 * tree into it, and puts Svelte's children back — before anything snapshots or hydrates.
 *
 * Pure string work over one tokenizer pass each (indexOf-driven, no DOM, no regex on a tag without
 * a mark): it runs on every response of an app that configures a transform.
 */
import { escapeAttr as escape_amp_quot } from '@ogygia/core/plugin/utils';
// (both realms load this module, the browser in tests: the browser realm's entry, which the build
// writes out as the two literals)
import {
	IMPLIED_CLOSERS,
	is_formatting,
	MarkupCursor,
	OG_BAKED,
	OG_HEAD,
	OpenElements,
	visit_attrs,
	ATTRS_HTML,
	type Space,
	type StandIns
} from '@ogygia/core/internal/instruments';

// ─── tokenizer ─────────────────────────────────────────────────────────────────────────────────────

type Tok =
	| { t: 'start'; name: string; start: number; end: number; name_end: number; self: boolean }
	| { t: 'end'; name: string; start: number; end: number }
	| { t: 'text'; start: number; end: number }
	| { t: 'comment'; start: number; end: number }
	| { t: 'raw'; start: number; end: number }
	| { t: 'other'; start: number; end: number };

export const VOID: ReadonlySet<string> = new Set([
	'area',
	'base',
	'br',
	'col',
	'embed',
	'hr',
	'img',
	'input',
	'link',
	'meta',
	'source',
	'track',
	'wbr',
	'param',
	'keygen',
	'frame'
]);

function is_space(c: number): boolean {
	return c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
}
/** One cut of a start tag: `[from, to)` goes, `text` takes its place. */
export interface AttrCut {
	from: number;
	to: number;
	text: string;
}

function keep_apart(html: string, name_end: number, from: number, to: number): string {
	const before = from > name_end ? html.charCodeAt(from - 1) : -1;
	const next = html.charCodeAt(to);
	const apart =
		to >= html.length ||
		is_space(next) ||
		next === 62 ||
		before === 34 ||
		before === 39 ||
		before === 47 ||
		(next === 47 && before === -1);
	return apart ? '' : ' ';
}

/** The cuts that take the attributes at `spans` (`[start, end)` each, in source order) out of the
 *  start tag whose name ends at `name_end`: each with the whitespace before it (spans next to each
 *  other cut as one), and {@link keep_apart}'s space in its place. */
export function attr_cuts(
	html: string,
	name_end: number,
	spans: readonly { start: number; end: number }[]
): AttrCut[] {
	const cuts: AttrCut[] = [];
	let at = name_end;
	for (const s of spans) {
		if (s.start < at) continue;
		let from = s.start;
		while (from > at && is_space(html.charCodeAt(from - 1))) from--;
		const last = cuts[cuts.length - 1];
		if (last !== undefined && from === at) last.to = s.end;
		else cuts.push({ from, to: s.end, text: '' });
		at = s.end;
	}
	for (const c of cuts) c.text = keep_apart(html, name_end, c.from, c.to);
	return cuts;
}

function is_alpha(c: number): boolean {
	return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

/** Where a tag name starting at `from` ends: for `has_custom_element`'s hop, which only asks whether
 *  a page may hold a custom element (a false yes costs one full read by the walk, never a miss). */
function read_name(html: string, from: number): number {
	let i = from;
	while (i < html.length) {
		const c = html.charCodeAt(i);
		if (is_space(c) || c === 62 || c === 47) break;
		i++;
	}
	return i;
}

/** `s` with its ASCII letters lower-cased and every other character as it is, as HTML lowers a tag
 *  name (`X-É` is `x-É`). A name with no upper-case ASCII letter comes back as it is. */
export function ascii_lower(s: string): string {
	let ascii = true;
	let upper = false;
	for (let k = 0; k < s.length; k++) {
		const c = s.charCodeAt(k);
		if (c > 127) ascii = false;
		else if (c >= 65 && c <= 90) upper = true;
	}
	if (!upper) return s;
	if (ascii) return s.toLowerCase();
	let out = '';
	for (let k = 0; k < s.length; k++) {
		const c = s.charCodeAt(k);
		out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : s[k];
	}
	return out;
}

/** A tag name, lower-cased (ASCII only) when it has an upper-case letter (the common case allocates
 *  nothing beyond the slice). */
export function tag_name(html: string, from: number, to: number): string {
	return ascii_lower(html.slice(from, to));
}

/**
 * The tokenizer: ONE token object, rewritten in place by each `next()` (a document is tens of
 * thousands of tokens; an object per token, or a generator, is garbage the collector pays for on
 * every request). Read a token's fields before the next `next()`.
 */
class Lexer {
	t: Tok['t'] = 'text';
	name = '';
	start = 0;
	end = 0;
	name_end = 0;
	self = false;
	readonly #html: string;
	readonly #at: MarkupCursor;
	constructor(html: string, open: OpenElements | null = null, stand_ins: StandIns | null = null) {
		this.#html = html;
		this.#at = new MarkupCursor(html, open, stand_ins);
	}
	get space(): Space {
		return this.#at.space;
	}
	get open(): OpenElements {
		return this.#at.open;
	}
	get contested(): boolean {
		return this.#at.contested;
	}
	get unclosed(): boolean {
		return this.#at.unclosed;
	}
	next(): boolean {
		const at = this.#at;
		if (!at.next()) return false;
		const html = this.#html;
		this.start = at.start;
		this.end = at.end;
		switch (at.kind) {
			case 0:
				this.t = at.raw ? 'raw' : 'text';
				break;
			case 1:
				this.t = 'start';
				this.name = at.name;
				this.name_end = at.ne;
				this.self = html.charCodeAt(at.end - 2) === 47;
				break;
			case 2:
				this.t = 'end';
				this.name = at.name;
				break;
			default:
				this.t = is_doctype(html, at.start) ? 'other' : 'comment';
		}
		return true;
	}
}

/** Is the markup at `at` a doctype (which the parser drops inside a body: no node)? Every other
 *  comment-like piece, a bogus one (`<?x>`, `<!x>`, `</ x>`) too, is a comment node. */
function is_doctype(html: string, at: number): boolean {
	return html.charCodeAt(at + 1) === 33 && tag_name(html, at + 2, at + 9) === 'doctype';
}

/** Where a closed comment's text starts: after `<!--`, or after `<!`, `<?` or `</` (a bogus one;
 *  `<?` keeps its `?` in the text). */
function comment_text_at(html: string, at: number): number {
	if (html.startsWith('<!--', at)) return at + 4;
	return html.charCodeAt(at + 1) === 63 ? at + 1 : at + 2;
}

interface Attr {
	name: string;
	value: string;
	/** span of the whole attribute (name through value), for removal */
	start: number;
	end: number;
}

/** (the attributes of a tag nobody asked about: one shared empty list, never an allocation per tag) */
const NO_ATTRS: readonly Attr[] = Object.freeze([]) as readonly Attr[];
/** (nothing to remove from a tag without ogygia's marks; only a tag with marks ever adds to its set) */
// static: the empty set, shared and never written
const NO_REMOVE = new Set<string>();
const OG_C: ReadonlySet<string> = new Set(['og-c']);

/** The attributes of the start tag whose name ends at `from`, read by core's tag walk as the browser
 *  reads them, in source order (repeats included: a remover drops every copy). */
function parse_attrs(html: string, from: number): Attr[] {
	const out: Attr[] = [];
	visit_attrs(html, from, (ns, ne, vs, ve, vq) => {
		let end = ne;
		if (vq !== -1) end = vq === 0 ? ve : ve + 1;
		out.push({
			name: html.slice(ns, ne).toLowerCase(),
			value: vq === -1 ? '' : decode(html.slice(vs, ve)),
			start: ns,
			end
		});
	});
	return out;
}

const NAMED: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	'#39': "'"
};

/** Decode character references (the common named ones and every numeric one): enough to compare two
 *  serializations of the same text or attribute value. */
export function decode(s: string): string {
	if (s.indexOf('&') === -1) return s;
	const out: string[] = [];
	let i = 0;
	for (;;) {
		const amp = s.indexOf('&', i);
		if (amp === -1) {
			out.push(s.slice(i));
			return out.join('');
		}
		out.push(s.slice(i, amp));
		const semi = s.indexOf(';', amp);
		if (semi === -1 || semi - amp > 10) {
			out.push('&');
			i = amp + 1;
			continue;
		}
		const ref = s.slice(amp + 1, semi);
		let ch: string | undefined;
		if (ref.charCodeAt(0) === 35) {
			const code =
				ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
			if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) ch = String.fromCodePoint(code);
		} else ch = NAMED[ref];
		if (ch === undefined) {
			out.push('&');
			i = amp + 1;
		} else {
			out.push(ch);
			i = semi + 1;
		}
	}
}

/** JSON safe inside an HTML comment: no `--`, no `>`. */
function comment_json(v: unknown): string {
	return replace_all(replace_all(JSON.stringify(v), '-', '\\u002d'), '>', '\\u003e');
}
function script_json(v: unknown): string {
	return replace_all(JSON.stringify(v), '<', '\\u003c');
}
/** `replaceAll` behind a native search: no copy when there is nothing to replace. */
function replace_all(s: string, from: string, to: string): string {
	return s.indexOf(from) === -1 ? s : s.replaceAll(from, to);
}

interface Frame {
	/** a custom element's id (K), or -1 */
	host: number;
	/** index of the next child of this element (for a host: the tag counter) */
	next: number;
	/** mark: inside the children of a planned host (the nearest one), -1 if none */
	under: number;
	/** settle: the render introduced this element (inside a host, not inside a tagged child) */
	introduced: boolean;
	/** settle: a stand-in's real tag */
	as?: string;
	hidden?: boolean;
	is_template?: boolean;
	rooted?: boolean;
	/** the region kind this element opened (an `<ogygia-region>`) */
	region?: 'island' | 'lake' | 'hole';
}

/** Every tag the parser may close an open element for, or ignore: the only tags settle ever writes
 *  as a stand-in, and the only ones the restorer swaps one back to (./restore.ts keeps its own copy;
 *  a test holds them equal). */
export const STAND_IN_TAGS: ReadonlySet<string> = IMPLIED_CLOSERS;

/** `list` cut to its first `k` entries: a reader's per-element frames following `OpenElements.cut`
 *  (one pop per element closed; a tag that closes nothing costs nothing). */
export function drop_to(list: unknown[], k: number): void {
	while (list.length > k) list.pop();
}

const DROP = -2;

function is_custom(name: string, foreign: Space): boolean {
	if (foreign || name.indexOf('-') === -1 || !is_alpha(name.charCodeAt(0))) return false;
	return !name.startsWith('ogygia-') && !name.startsWith('og-');
}

/** Who renders a region's inside, for Svelte ownership: a hole's and a lake's are opaque to any
 *  hydration — and so is a BAKED live region's (its first HTML is one `{@html}` string to Svelte), the
 *  same set the client calls opaque (region-attrs.ts `OPAQUE_SELECTOR`). Restoring a host in there to
 *  Svelte's render undid what the server's transform wrote for no hydration to follow (a closed
 *  dropdown lost `hidden` and pushed the page down until its own runtime set it again). */
function region_kind(attrs: Attr[]): 'island' | 'lake' | 'hole' {
	if (attrs.some((a) => a.name === 'endpoint')) return 'hole';
	if (attrs.some((a) => (a.name === 'wake' && a.value === 'none') || a.name === OG_BAKED))
		return 'lake';
	return 'island';
}

/** The kind of the `<ogygia-region>` whose name ends at `name_end`. */
export function region_at(html: string, name_end: number): 'island' | 'lake' | 'hole' {
	return region_kind(parse_attrs(html, name_end));
}

/** Is `name` (lower-case) a custom element's name outside svg and math, and not ogygia's own? */
export function custom_name(name: string): boolean {
	return is_custom(name, false);
}

/** What a start tag opens, to the browser: no template (`TEMPLATE_NONE`), a plain template whose
 *  content stays inert, where no restore reaches (`TEMPLATE_PLAIN`), or a declarative shadow root on
 *  the element it opens in (`TEMPLATE_ROOT`). */
export const TEMPLATE_NONE = 0;
export const TEMPLATE_PLAIN = 1;
export const TEMPLATE_ROOT = 2;

// @why only these and a valid custom element name take a shadow root (test: test/rewrite.test.ts › a host in a template the browser keeps inert, a plain one, one with a mode it does not know, a second on one host or one on a host that takes no shadow root, renders with no marks, and the page calls no restore for it (#2529))
const SHADOW_HOSTS: ReadonlySet<string> = new Set([
	'article',
	'aside',
	'blockquote',
	'body',
	'div',
	'footer',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'header',
	'main',
	'nav',
	'p',
	'section',
	'span'
]);
const NOT_CUSTOM: ReadonlySet<string> = new Set([
	'annotation-xml',
	'color-profile',
	'font-face',
	'font-face-src',
	'font-face-uri',
	'font-face-format',
	'font-face-name',
	'missing-glyph'
]);

// @why Chromium and Firefox attach a shadow root to any element whose name starts with an ASCII letter and holds a dash, but for the reserved names, and WebKit only to the spec's older PCENChar names; where they disagree the host is planned, since a mark the page leaves inert is harmless and a host left unrestored is broken (test: test/browser/rewrite.test.ts › a host in a shadow root on an element whose name the engine takes for a custom element is restored, in each engine; one it refuses keeps its marks inert (#2529))
function valid_custom_name(name: string): boolean {
	return is_alpha(name.charCodeAt(0)) && name.indexOf('-') !== -1 && !NOT_CUSTOM.has(name);
}

/**
 * What the start tag `name` (in `space`, its attributes from `name_end`) opens, as the browser reads
 * it: a `<template>` is a declarative shadow root only with a mode of open or closed, on an element
 * that takes one (`host`: the element it opens in, `undefined` when that is outside the markup read),
 * and only the first on it (`rooted`: one already attached there). Every other template is plain.
 */
export function template_kind(
	name: string,
	space: Space,
	html: string,
	name_end: number,
	host: string | undefined,
	rooted: boolean
): number {
	if (name !== 'template' || space !== false) return TEMPLATE_NONE;
	if (rooted || host === undefined) return TEMPLATE_PLAIN;
	if (!SHADOW_HOSTS.has(host) && !valid_custom_name(host)) return TEMPLATE_PLAIN;
	let mode = '';
	visit_attrs(html, name_end, (ns, ne, vs, ve) => {
		if (ne - ns !== 14 || ascii_lower(html.slice(ns, ne)) !== 'shadowrootmode') return false;
		mode = ascii_lower(decode(html.slice(vs, ve)));
		return true;
	});
	return mode === 'open' || mode === 'closed' ? TEMPLATE_ROOT : TEMPLATE_PLAIN;
}

// @why markup after </body> is the page shell's, never Svelte's render, though the browser puts it in the body (test: test/rewrite.test.ts › a host after </body> of a Kit-hydrated page is not Svelte’s: it keeps no marks, chunk by chunk and read whole, and the region’s host keeps its plan (#2544))
function leave_body(frames: readonly { owned: boolean; region?: boolean }[]): void {
	for (const f of frames) {
		if (f.region) return;
		f.owned = false;
	}
}

function parent_name(open: OpenElements): string | undefined {
	return open.cut > 0 ? open.name_at(open.cut - 1) : undefined;
}

/** Text the serializer could change: whitespace-only, or with leading / trailing whitespace. */
function trimmable(s: string): boolean {
	if (!s.length) return false;
	const a = s.charCodeAt(0);
	const b = s.charCodeAt(s.length - 1);
	return (
		is_space(a) ||
		is_space(b) ||
		a === 160 ||
		b === 160 ||
		s.indexOf('&nbsp;') !== -1 ||
		s.indexOf('&#160;') !== -1
	);
}

// ─── mark ──────────────────────────────────────────────────────────────────────────────────────────

/** `document`: a page render. `region`: a region answer (a hole, a lake remount) — every custom
 *  element in it gets a plan, since the page morphs it over live hosts. */
export type TransformKind = 'document' | 'region';

interface HostRecord {
	planned: boolean;
	inert: boolean;
	attrs: Record<string, string>;
	/** child i: an element's attributes, a text node's original text */
	children: Map<number, { attrs?: Record<string, string>; text?: string }>;
	/** og-t n: the original text */
	texts: Map<number, string>;
	text_next: number;
	/** the original inner HTML span, for the dev check */
	inner_start: number;
	inner_end: number;
}

/** (the record of a host ogygia won't restore: shared, never written) */
const NO_RECORD: Record<string, string> = Object.freeze({}) as Record<string, string>;
// static: the empty record, shared and never written
const NO_CHILDREN: HostRecord['children'] = new Map();
// static: the empty record, shared and never written
const NO_TEXTS: HostRecord['texts'] = new Map();

export interface MarkRecord {
	kind: TransformKind;
	source: string;
	hosts: Map<number, HostRecord>;
	/** each host left without the plan it would have had */
	lost: readonly LostPlan[];
	/** a planned host opens after the page's body ended: its restore cannot wait in front of `</body>` */
	late: boolean;
}

const attr_map = (attrs: Attr[]): Record<string, string> => {
	const m: Record<string, string> = {};
	for (const a of attrs) m[a.name] = a.value;
	return m;
};

/**
 * Which custom elements (in document order) get a plan: every one in an ANSWER — markup the runtime
 * morphs into a live page (a hole / lake answer, or a document the router fetched: `answer`) — whose
 * hosts meet live ones its own runtime already rendered, so they must arrive in the form the restorer
 * gives (Svelte's children in the light DOM), never in the transform's server form only the
 * component's first hydrate reads (that form, morphed into a live host, left the transform's tree in
 * its light DOM: a site nav collapsed to one unstyled item after an in-place navigation). In a
 * document loaded as one, every one in Svelte-owned markup, and every one with Svelte-owned markup or
 * a hole below it (a server-owned host around an island or a hole: adopting it would reach into a
 * region ogygia hydrates or swaps — a web component relocating its slotted children moved a hole's
 * fallback twice, and its tabs kept a second copy of a document listener). A first pass, so the
 * marking pass knows a host's plan before it reaches the host's children.
 */
function plan_hosts(html: string, o: MarkOptions): Plans {
	const kind: TransformKind = o.doc ? 'document' : 'region';
	const csr = o.csr;
	const planned: boolean[] = [];
	const inert: boolean[] = [];
	const names: string[] = [];
	const unsure = new Map<number, string>();
	const doubt = (k: number, why: string): void => {
		if (!unsure.has(k)) unsure.set(k, why);
	};
	let doubts = 0;
	let doubting = false;
	const context = o.context ?? [];
	const stack: {
		host: number;
		owned: boolean;
		name: string;
		under: number;
		done: boolean;
		hidden: boolean;
		rooted: boolean;
		region?: boolean;
	}[] = context.map((name) => ({
		host: -1,
		owned: o.owned,
		name,
		under: -1,
		done: false,
		hidden: o.inert ?? false,
		rooted: false
	}));
	const lose = (frames: typeof stack, from: number, end: boolean, own: boolean): void => {
		for (let j = from; j < frames.length; j++) {
			const f = frames[j];
			if (f.done) continue;
			const formatting = is_formatting(f.name);
			if (own && j === from && (j === frames.length - 1 || !formatting)) continue;
			if (f.host !== -1) doubt(f.host, 'something other than its own end tag closes it');
			else if (formatting) {
				for (let i = 0; i < j; i++)
					if (frames[i].host !== -1)
						doubt(
							frames[i].host,
							`a <${f.name}> in it closes early, and the browser may open it again with what follows`
						);
			} else if (f.under !== -1 && end)
				doubt(f.under, `something other than its own end tag closes the <${f.name}> in it`);
		}
	};
	let in_body = kind !== 'document';
	let ended = false;
	for (const tok = new Lexer(html, new OpenElements(context, o.form)); tok.next();) {
		if (tok.contested) break;
		const open = tok.open;
		doubting = open.doubt !== -1;
		if (open.doubts !== doubts) {
			doubts = open.doubts;
			for (const f of stack)
				if (f.host !== -1)
					doubt(f.host, `the browser may build it apart from its markup: ${open.doubt_why}`);
		}
		if (tok.t === 'start') {
			const name = tok.name;
			if (name === 'body') in_body = true;
			lose(stack, open.cut, false, false);
			drop_to(stack, open.cut);
			if (open.taken_out !== -1 && open.taken_out < stack.length) stack[open.taken_out].done = true;
			if (open.ignored) continue;
			const parent = stack[stack.length - 1];
			const foreign = tok.space;
			let owned =
				(name === 'body' && kind === 'document' && csr) || (parent ? parent.owned : o.owned);
			// a hole: ogygia swaps its inside rather than hydrating it — not Svelte-owned, but reached into
			let swapped = false;
			if (name === 'ogygia-region') {
				const region = region_kind(parse_attrs(html, tok.name_end));
				owned = region === 'island';
				swapped = region === 'hole';
			}
			const t = template_kind(
				name,
				foreign,
				html,
				tok.name_end,
				parent?.name,
				parent?.rooted ?? false
			);
			if (t === TEMPLATE_ROOT && parent) parent.rooted = true;
			// @why a plain template's content is inert, so no restore reads it (test: test/browser/restore.test.ts › a host inside a plain template’s content is never planned and keeps no marks, the host around the template is restored (#2529))
			const hidden = (parent ? parent.hidden : (o.inert ?? false)) || t === TEMPLATE_PLAIN;
			let host = -1;
			if (in_body && is_custom(name, foreign)) {
				host = planned.length;
				planned.push(!hidden && (o.all || owned));
				inert.push(hidden);
				names.push(name);
				if (doubting)
					doubt(host, `the browser may build it apart from its markup: ${open.doubt_why}`);
			}
			// markup ogygia hydrates (Svelte-owned) or swaps (a hole) starts here: every host above it gets the plan
			if (!hidden && (owned || swapped) && !(parent ? parent.owned : o.owned))
				for (const f of stack) if (f.host !== -1) planned[f.host] = true;
			const under = parent && parent.host !== -1 && in_body ? parent.host : -1;
			if (open.pushed)
				stack.push({
					host,
					owned,
					name,
					under,
					done: false,
					hidden,
					rooted: false,
					region: name === 'ogygia-region'
				});
		} else if (tok.t === 'end') {
			const k = open.cut;
			const own = k < stack.length && stack[k].name === tok.name;
			if (k >= stack.length && open.taken_out === -1)
				for (const f of stack)
					if (f.host !== -1)
						doubt(
							f.host,
							`an </${tok.name}> in it closes nothing, and could close an element of its render`
						);
			lose(stack, k, true, own);
			drop_to(stack, k);
			if (open.taken_out !== -1 && open.taken_out < stack.length) stack[open.taken_out].done = true;
			if (open.body_ended && !ended) {
				ended = true;
				leave_body(stack);
			}
		}
	}
	lose(stack, context.length, true, false);
	const lost: LostPlan[] = [];
	for (const [k, why] of unsure) {
		if (planned[k]) lost.push({ name: names[k], why });
		planned[k] = false;
	}
	return { planned, inert, lost };
}

interface Plans {
	planned: boolean[];
	inert: boolean[];
	lost: LostPlan[];
}

/** A host left without the plan it would have had, and why. */
export interface LostPlan {
	name: string;
	why: string;
}

/** Is there any custom element (in a document: after `<body`) — a hop from `<` to `<` reading only
 *  tag names, no tokenization. Most pages of most apps have none, and then there is nothing to mark. */
function has_custom_element(html: string, document: boolean): boolean {
	// oxlint-disable-next-line ogygia/one-markup-walk -- a prefilter, a false yes only
	let at = document ? html.indexOf('<body') : 0;
	if (at === -1) return false;
	for (at = html.indexOf('<', at); at !== -1; at = html.indexOf('<', at + 1)) {
		if (!is_alpha(html.charCodeAt(at + 1))) continue;
		const ne = read_name(html, at + 1);
		const dash = html.indexOf('-', at + 1);
		if (dash !== -1 && dash < ne && is_custom(tag_name(html, at + 1, ne), false)) return true;
	}
	return false;
}

/**
 * Tag `html` for the transform. `csr`: a Kit-hydrated document (its whole body is Svelte's, except
 * lakes and holes). `answer`: a document the router fetched, morphed into the live page (every host
 * planned, as in a region answer — see `plan_hosts`). Returns the tagged HTML, or `null` when there is
 * no custom element to tag (the transform then gets the HTML as is, and settle has nothing to do).
 */
export function mark(
	html: string,
	kind: TransformKind,
	csr: boolean,
	answer = false
): { html: string; record: MarkRecord } | null {
	if (!has_custom_element(html, kind === 'document')) return null;
	return mark_with(html, {
		doc: kind === 'document',
		csr,
		all: answer || kind !== 'document',
		owned: false
	});
}

/** How {@link mark_with} reads the markup it marks. */
export interface MarkOptions {
	/** a whole document: custom elements count from `<body` on, and `csr` makes the body Svelte's */
	doc: boolean;
	csr: boolean;
	/** every host gets a plan (an answer) */
	all: boolean;
	/** the markup sits inside Svelte-owned markup (an element cut out of a page at that point) */
	owned: boolean;
	/** the open elements the markup sits in, outermost first, and whether a form is open there */
	context?: readonly string[];
	form?: boolean;
	/** the markup sits in content the browser keeps inert, a plain template's: no host in it is planned */
	inert?: boolean;
}

/** {@link mark} with the reading spelled out: for one element cut out of a page, where the page
 *  around it decides whether it sits in Svelte-owned markup. */
export function mark_with(
	html: string,
	o: MarkOptions
): { html: string; record: MarkRecord } | null {
	const kind: TransformKind = o.doc ? 'document' : 'region';
	const { planned, inert, lost } = plan_hosts(html, o);
	if (!planned.length) return null;
	const out: string[] = [];
	let pos = 0;
	const hosts = new Map<number, HostRecord>();
	let next_k = 0;
	const context = o.context ?? [];
	const stack: Frame[] = context.map(() => ({
		host: -1,
		next: 0,
		under: -1,
		introduced: false,
		hidden: o.inert ?? false
	}));
	let in_body = kind !== 'document';
	let last_was_pre_start = false;
	let late = false;

	const top = () => stack[stack.length - 1];
	const under_now = () => (top() ? top().under : -1);

	for (const tok = new Lexer(html, new OpenElements(context, o.form)); tok.next();) {
		if (tok.contested) break;
		if (tok.t === 'start') {
			const name = tok.name;
			if (name === 'body') in_body = true;
			const open = tok.open;
			if (open.ignored) {
				const parent = top();
				if (parent && parent.host !== -1 && in_body && name !== 'body' && name !== 'html') {
					out.push(html.slice(pos, tok.name_end), ` og-c="${parent.host}.-"`);
					pos = tok.name_end;
				}
				continue;
			}
			let escapes = false;
			for (let j = open.cut; j < stack.length; j++) if (stack[j].host !== -1) escapes = true;
			drop_to(stack, open.cut);
			const parent = top();
			const foreign = tok.space;
			const custom = in_body && is_custom(name, foreign);
			const child_of_host = !!parent && parent.host !== -1 && in_body;
			const recorded =
				(custom && planned[next_k] === true) || (child_of_host && planned[parent.host] === true);
			const attrs = recorded ? parse_attrs(html, tok.name_end) : (NO_ATTRS as Attr[]);
			// the child tag: this element is child i of the custom element above it (a declarative
			// shadow template is not a child once parsed: it becomes the host's shadow root)
			const s_mark = escapes && in_body ? ' og-s' : '';
			let c_mark = '';
			const t = template_kind(
				name,
				foreign,
				html,
				tok.name_end,
				parent_name(open),
				parent?.rooted ?? false
			);
			if (t === TEMPLATE_ROOT && parent) parent.rooted = true;
			if (child_of_host && t !== TEMPLATE_ROOT) {
				const i = parent.next++;
				c_mark = ` og-c="${parent.host}.${i}"`;
				if (planned[parent.host])
					hosts.get(parent.host)!.children.set(i, { attrs: attr_map(attrs) });
			}
			let host = -1;
			let h_mark = '';
			if (custom) {
				host = next_k++;
				const is_planned = planned[host] ?? false;
				// (a host ogygia won't restore: its marks are stripped whatever the transform does —
				// nothing about it is recorded, no maps made)
				hosts.set(host, {
					planned: is_planned,
					inert: inert[host] ?? false,
					attrs: is_planned ? attr_map(attrs) : NO_RECORD,
					children: is_planned ? new Map() : NO_CHILDREN,
					texts: is_planned ? new Map() : NO_TEXTS,
					text_next: 0,
					inner_start: tok.end,
					inner_end: tok.end
				});
				h_mark = is_planned ? ` og-h="${host}"` : ` og-u="${host}"`;
				if (is_planned && open.body_ended) late = true;
			}
			if (s_mark || c_mark || h_mark) {
				out.push(html.slice(pos, tok.name_end), `${s_mark}${c_mark}${h_mark}`);
				pos = tok.name_end;
			}
			if (open.pushed) {
				stack.push({
					host,
					next: 0,
					// the text marks: inside a planned host's children, the nearest planned host
					under: host !== -1 && planned[host] ? host : under_now(),
					introduced: false,
					hidden: (parent ? (parent.hidden ?? false) : (o.inert ?? false)) || t === TEMPLATE_PLAIN,
					is_template: t !== TEMPLATE_NONE
				});
			}
			last_was_pre_start = name === 'pre' || name === 'listing';
			continue;
		}
		if (tok.t === 'end') {
			const k = tok.open.cut;
			for (let j = stack.length - 1; j >= k; j--) {
				const f = stack[j];
				if (f.host !== -1) hosts.get(f.host)!.inner_end = tok.start;
			}
			drop_to(stack, k);
			last_was_pre_start = false;
			continue;
		}
		if (tok.t === 'text' || tok.t === 'comment') {
			const parent = top();
			if (parent && parent.host !== -1 && in_body && !hosts.get(parent.host)!.planned) {
				// a host ogygia will not restore: only its element children carry a tag (the stand-in
				// pass reads those); a comment before a text or comment node would sit between a
				// position-based adopter's own marker and its node
				parent.next++;
			} else if (parent && parent.host !== -1 && in_body) {
				const i = parent.next++;
				const rec = hosts.get(parent.host)!;
				if (tok.t === 'text') {
					const raw = html.slice(tok.start, tok.end);
					rec.children.set(i, { text: raw });
					out.push(html.slice(pos, tok.start), `<!--og-c ${parent.host}.${i} t-->`);
				} else {
					rec.children.set(i, {});
					out.push(html.slice(pos, tok.start), `<!--og-c ${parent.host}.${i} c-->`);
				}
				pos = tok.start;
			} else if (tok.t === 'text' && parent && under_now() !== -1 && !last_was_pre_start) {
				const raw = html.slice(tok.start, tok.end);
				if (trimmable(raw)) {
					const k = under_now();
					const rec = hosts.get(k)!;
					const n = rec.text_next++;
					rec.texts.set(n, raw);
					out.push(html.slice(pos, tok.start), `<!--og-t ${k}.${n}-->`);
					pos = tok.start;
				}
			}
			if (tok.t === 'comment' && !tok.unclosed) {
				const at = comment_text_at(html, tok.start);
				if (html.startsWith('og-', at)) {
					let s = top()?.hidden ? -1 : stack.length - 1;
					while (s >= 0 && !(stack[s].is_template ?? false) && !(planned[stack[s].host] ?? false))
						s--;
					const k = s >= 0 && !(stack[s].is_template ?? false) ? stack[s].host : -1;
					out.push(html.slice(pos, at), `og-e ${k === -1 ? '-' : k} `);
					pos = at;
				}
			}
			last_was_pre_start = false;
			continue;
		}
		last_was_pre_start = false;
	}
	if (!hosts.size) return null;
	out.push(html.slice(pos));
	return { html: out.join(''), record: { kind, source: html, hosts, lost, late } };
}

/** Does `html` close everything it opens, and nothing it did not? A render's result is spliced into
 *  the page in place of its element: an unclosed tag, comment or raw-text element there would take
 *  in the rest of the page, and a stray end tag would close an element of the page around it. */
export function closes_all(html: string): boolean {
	return close_failure(html) === null;
}

export function near(html: string, end: number): string {
	const from = Math.max(0, end - NEAR);
	return JSON.stringify(`${from === 0 ? '' : '…'}${html.slice(from, end)}`);
}

const NEAR = 40;

/** Why `html` does not close what it opens (see {@link closes_all}), or why the browser may read it
 *  differently from ogygia (`contested`); `null` when it closes all and reads alike. A start tag
 *  settle stands in ({@link stands_in}) is read as the `<og-as>` it goes out as. */
export function close_failure(
	html: string,
	form = false
): { why: string; contested: boolean } | null {
	const plain = plain_failure(html, form);
	return plain === RESTRUCTURES ? settled_failure(html, form) : plain;
}

type Failure = { why: string; contested: boolean } | null;

/** `plain_failure`'s answer when the render must be read the settle way: not a verdict. */
export const RESTRUCTURES: { why: string; contested: boolean } = { why: '', contested: false };

/** The render-result check read as written, or {@link RESTRUCTURES} where a start tag the browser
 *  restructures could go out as a stand-in (the render has og marks, or the tag is a link). */
export function plain_failure(html: string, form: boolean): Failure {
	return check_walk(html, form, null);
}

/** The render-result check read as settle emits the render: its stand-ins taken as `<og-as>`. */
export function settled_failure(html: string, form: boolean): Failure {
	return check_walk(html, form, new Emits(html, []));
}

function check_walk(html: string, form: boolean, emits: Emits | null): Failure {
	let height = 0;
	let marked = -1;
	let linked: readonly string[] = [];
	let link = '';
	const at = new MarkupCursor(html, new OpenElements([], form), emits);
	while (at.next()) {
		const open = at.open;
		if (at.kind === 1) {
			if (emits === null) {
				if (
					(open.cut < height || open.ignored || open.taken_out !== -1) &&
					(at.name === 'a' ||
						at.name === 'nobr' ||
						(marked === -1 ? (marked = og_within(html)(0, html.length) ? 1 : 0) : marked) === 1)
				)
					return RESTRUCTURES;
			} else {
				if (emits.adopted !== null) {
					linked = open.taken_out === -1 ? emits.adopted : [at.name];
					link = at.name;
				}
				emits.opened(open);
			}
		}
		if (at.contested)
			return { why: `at ${near(html, at.end)}: ${open.contested}`, contested: true };
		if (at.kind === 2) {
			if (open.cut === height && open.taken_out === -1) {
				const cause = linked.includes(at.name)
					? `an <${link}> inside an <${link}>, which the browser closes there, so `
					: '';
				return { why: `${cause}${blocked(open, at.name)}`, contested: false };
			}
			emits?.closed(open);
		}
		if (at.unclosed) return { why: 'it ends inside a tag or comment', contested: false };
		if (at.kind === 1 || at.kind === 2) height = open.height;
		else if (at.kind === 0 && !at.raw && at.end === html.length && opens_at_end(html, at.start))
			return { why: 'it ends inside a tag or comment', contested: false };
	}
	return left_open(at.open, height);
}

/** Settle's reading of each start tag: whether it goes out as `<og-as>`, and ogygia's marks on it,
 *  kept in step with the elements it opens (`stack`). Settle and the render-result check drive the
 *  same one, so they cannot read a render apart. */
class Emits implements StandIns {
	readonly stack: Introduced[];
	readonly og = new OgMarks();
	readonly #og_in: (from: number, to: number) => boolean;
	/** What the last start tag would close (`would_close`), or -1. */
	implied = -1;
	/** The last start tag carries an og mark (`og` read it). */
	marked = false;
	/** The last start tag's attributes, read when it is marked or closes something; else none. */
	attrs: readonly Attr[] = NO_ATTRS;
	/** The render made the last start tag's element. */
	introduced = false;
	/** The last start tag goes out as `<og-as>`. */
	stand_in = false;
	/** The elements the last start tag closes when it is a link the page wrote inside a link. */
	adopted: string[] | null = null;

	constructor(html: string, stack: Introduced[]) {
		this.stack = stack;
		this.#og_in = og_within(html);
	}

	stands_in(
		html: string,
		name: string,
		ne: number,
		start: number,
		end: number,
		attrs: number,
		open: OpenElements
	): boolean {
		const implied =
			!open.cdata && open.opens_html(name, (attrs & ATTRS_HTML) !== 0)
				? open.would_close(name)
				: -1;
		const marked = this.#og_in(start, end);
		this.implied = implied;
		this.marked = marked;
		this.attrs = marked || implied >= 0 ? parse_attrs(html, ne) : NO_ATTRS;
		if (marked) this.og.read(this.attrs);
		const stack = this.stack;
		this.introduced = introduced_in(
			stack[stack.length - 1],
			marked && (this.og.c !== undefined || this.og.s)
		);
		this.stand_in = stands_in(implied, this.introduced, stack);
		this.adopted =
			implied >= 0 && !this.stand_in && (name === 'a' || name === 'nobr')
				? names_from(open, implied)
				: null;
		return this.stand_in;
	}

	/** The start tag read last opened what it opened: keep `stack` in step. */
	opened(open: OpenElements): void {
		if (open.ignored) return;
		drop_to(this.stack, open.cut);
		if (open.pushed)
			this.stack.push({ host: this.marked ? this.og.host : -1, introduced: this.introduced });
	}

	/** An end tag closed what it closed. */
	closed(open: OpenElements): void {
		drop_to(this.stack, open.cut);
	}
}

function names_from(open: OpenElements, from: number): string[] {
	const out: string[] = [];
	for (let i = from; i < open.height; i++) out.push(open.name_at(i));
	return out;
}

function left_open(open: OpenElements, height: number): { why: string; contested: boolean } | null {
	let i = height;
	while (i !== 0 && open.name_at(i - 1) === '') i--;
	return i === 0 ? null : { why: `it leaves <${open.name_at(i - 1)}> open`, contested: false };
}

type Introduced = { host: number; introduced: boolean };

/** Did the render introduce an element: inside a host or an element it introduced, and neither a
 *  tagged child (`og-c`) nor set apart (`og-s`)? */
function introduced_in(parent: Introduced | undefined, marked: boolean): boolean {
	return parent !== undefined && !marked && (parent.host !== -1 || parent.introduced);
}

/** Settle's stand-in rule, which the render-result check reads by too: a start tag the parser would
 *  restructure (`implied`, from `would_close`: an element it closes or adopts away, or -2 when it is
 *  dropped) goes out as `<og-as>` where the render made either side of it. */
function stands_in(implied: number, introduced: boolean, stack: readonly Introduced[]): boolean {
	if (implied === -1) return false;
	return introduced || (implied !== DROP && stack[implied]?.introduced === true);
}

/** ogygia's marks on one start tag, read alike by settle and the render-result check. */
class OgMarks {
	/** Any `og-` attribute. */
	has = false;
	/** The first `og-c`. */
	c: Attr | undefined = undefined;
	/** The first `og-h` or `og-u`. */
	h: Attr | undefined = undefined;
	/** An `og-s`. */
	s = false;
	/** The host id `h` names, or -1 (none, or a value that is not one). */
	host = -1;

	read(attrs: readonly Attr[]): void {
		this.has = false;
		this.c = undefined;
		this.h = undefined;
		this.s = false;
		for (let j = 0; j < attrs.length; j++) {
			const a = attrs[j];
			if (!a.name.startsWith('og-')) continue;
			this.has = true;
			if (a.name === 'og-c') this.c ??= a;
			else if (a.name === 'og-h' || a.name === 'og-u') this.h ??= a;
			else if (a.name === 'og-s') this.s = true;
		}
		this.host = this.h === undefined ? -1 : host_id(this.h.value);
	}
}

function blocked(open: OpenElements, name: string): string {
	const end = `</${name}>`;
	for (let i = open.height - 1; i >= 0; i--)
		if (open.name_at(i) === name)
			return `an open <${open.innermost_special}> keeps ${end} from closing it`;
	return `${end} closes an element around it`;
}

function opens_at_end(html: string, from: number): boolean {
	for (let lt = html.indexOf('<', from); lt !== -1; lt = html.indexOf('<', lt + 1)) {
		if (lt + 1 === html.length) return true;
		const c = html.charCodeAt(lt + 1);
		if (is_alpha(c) || c === 33 || c === 47) return true;
	}
	return false;
}

// ─── settle ────────────────────────────────────────────────────────────────────────────────────────

/** How the stand-ins keep their element's box before the restore swaps them back (zero specificity:
 *  the component's own class rules still win). */
export const STAND_IN_CSS: string = `:where(og-as){display:inline}:where(og-as[tag=address],og-as[tag=article],og-as[tag=aside],og-as[tag=blockquote],og-as[tag=center],og-as[tag=details],og-as[tag=dialog],og-as[tag=dir],og-as[tag=div],og-as[tag=dl],og-as[tag=dd],og-as[tag=dt],og-as[tag=fieldset],og-as[tag=figcaption],og-as[tag=figure],og-as[tag=footer],og-as[tag=form],og-as[tag=header],og-as[tag=hgroup],og-as[tag=main],og-as[tag=menu],og-as[tag=nav],og-as[tag=ol],og-as[tag=p],og-as[tag=search],og-as[tag=section],og-as[tag=summary],og-as[tag=ul],og-as[tag=h1],og-as[tag=h2],og-as[tag=h3],og-as[tag=h4],og-as[tag=h5],og-as[tag=h6],og-as[tag=pre],og-as[tag=listing],og-as[tag=hr],og-as[tag=xmp]){display:block}:where(og-as[tag=li]){display:list-item}:where(og-as[tag=table]){display:table}:where(og-as[tag=button]){display:inline-block}`;

export interface Settled {
	html: string;
	/** planned hosts (with a shadow plan) — the page needs the restorer */
	planned: number;
	/** stand-ins written */
	stand_ins: number;
	/** the planned hosts and stand-ins the page shows (not inside a template's content): what a
	 *  later chunk's restore finds */
	shown: number;
	/** `data-og-head` assets lifted out of a document's body, for its head (deduped by key) */
	head: string[];
	/** dev: each planned Svelte-owned host's original children, for the browser's check */
	check?: Record<string, string>;
}

/** The attributes a restore resets: `name → Svelte's value`, or `null` to remove. */
function attr_diff(
	now: Attr[],
	was: Record<string, string>,
	keep: Set<string>
): Record<string, string | null> | null {
	let diff: Record<string, string | null> | null = null;
	const seen = new Set<string>();
	for (const a of now) {
		if (a.name.startsWith('og-')) continue;
		seen.add(a.name);
		if (a.name in was) {
			if (was[a.name] !== a.value) (diff ??= {})[a.name] = was[a.name];
		} else if (!keep.has(a.name)) (diff ??= {})[a.name] = null;
	}
	for (const name in was)
		if (!seen.has(name) && !name.startsWith('og-')) (diff ??= {})[name] = was[name];
	return diff;
}

/** Rewrite a start tag: drop the attributes named in `drop`, append `add`, rename to `rename`. */
function rewrite_start(
	html: string,
	tok: { start: number; end: number; name_end: number },
	attrs: Attr[],
	drop: ReadonlySet<string>,
	add: string,
	rename?: string
): string {
	let s = `<${rename ?? html.slice(tok.start + 1, tok.name_end)}`;
	const name_end = tok.name_end;
	let at = name_end;
	let from = -1;
	let to = name_end;
	for (const a of attrs) {
		if (a.start < to || !drop.has(a.name)) continue;
		let f = a.start;
		while (f > to && is_space(html.charCodeAt(f - 1))) f--;
		if (from !== -1 && f === to) {
			to = a.end;
			continue;
		}
		if (from !== -1) {
			s += html.slice(at, from) + keep_apart(html, name_end, from, to);
			at = to;
		}
		from = f;
		to = a.end;
	}
	if (from !== -1) {
		s += html.slice(at, from) + keep_apart(html, name_end, from, to);
		at = to;
	}
	const close = html.charCodeAt(tok.end - 2) === 47 ? tok.end - 2 : tok.end - 1;
	return s + html.slice(at, close) + add + html.slice(close, tok.end);
}

/** Does the tag at `[from, to)` hold `needle`? A forward-only cursor: tags come in document order,
 *  so each occurrence is searched for once (a search from every tag is quadratic in the gaps). */
function within(html: string, needle: string): (from: number, to: number) => boolean {
	let at = html.indexOf(needle, 0);
	return (from, to) => {
		if (at !== -1 && at < from) at = html.indexOf(needle, from);
		return at !== -1 && at < to;
	};
}

const OG_MARK = /[\t\n\f\r "'/]og-/gi;

function og_within(html: string): (from: number, to: number) => boolean {
	OG_MARK.lastIndex = 0;
	let at = OG_MARK.exec(html)?.index ?? -1;
	return (from, to) => {
		if (at !== -1 && at < from) {
			OG_MARK.lastIndex = from;
			at = OG_MARK.exec(html)?.index ?? -1;
		}
		return at !== -1 && at < to;
	};
}

function has_attr(attrs: readonly Attr[], name: string): boolean {
	for (let j = 0; j < attrs.length; j++) if (attrs[j].name === name) return true;
	return false;
}

function id_at(s: string, from: number, to: number): number {
	const n = to - from;
	if (n < 1 || n > 9 || (n > 1 && s.charCodeAt(from) === 48)) return -1;
	let id = 0;
	for (let j = from; j < to; j++) {
		const c = s.charCodeAt(j);
		if (c < 48 || c > 57) return -1;
		id = id * 10 + (c - 48);
	}
	return id;
}

function host_id(value: string): number {
	return id_at(value, 0, value.length);
}

function ref_at(s: string, from: number, to: number): { k: number; i: number } | null {
	const dot = s.indexOf('.', from);
	if (dot === -1 || dot >= to) return null;
	const k = id_at(s, from, dot);
	const i = k === -1 ? -1 : id_at(s, dot + 1, to);
	return i === -1 ? null : { k, i };
}

function child_ref(value: string): { k: number; i: number } | null {
	return ref_at(value, 0, value.length);
}

function comment_ref_end(html: string, at: number, end: number): number {
	const sp = html.indexOf(' ', at + 9);
	return sp === -1 || sp > end - 3 ? end - 3 : sp;
}

/**
 * Settle a render's output: ONE walk, in document order. A host's plan is decided at its own start
 * tag (where the render writes `og-shadow`), so its children's marks, which come after it, are read
 * knowing it.
 */
export function settle(
	html: string,
	record: MarkRecord,
	opts: { dev?: boolean; context?: readonly string[]; form?: boolean } = {}
): Settled {
	const plan = new Set<number>();
	const head_in = within(html, OG_HEAD);
	const out: string[] = [];
	let pos = 0;
	const context = opts.context ?? [];
	const elements = new OpenElements(context, opts.form);
	const stack: Frame[] = context.map(() => ({
		host: -1,
		next: 0,
		under: -1,
		introduced: false
	}));
	const head: string[] = [];
	const head_keys = new Set<string>();
	let head_cut: { start: number; name: string; depth: number; key: string } | null = null;
	let stand_ins = 0;
	let shown = 0;
	let pending_text: { k: number; i: number; comment_at: number; og: 'c' | 't' } | null = null;
	const doc = record.kind === 'document';

	/** Close a pending text mark: `text` is the text that follows it in the output (or null: none). */
	const finish_text = (text: string | null) => {
		const p = pending_text!;
		pending_text = null;
		const rec = record.hosts.get(p.k);
		const was = p.og === 'c' ? rec?.children.get(p.i)?.text : rec?.texts.get(p.i);
		if (was === undefined) {
			out[p.comment_at] = '';
			return;
		}
		if (!plan.has(p.k)) {
			// a host with no plan: its mark goes. But a render around it may still have trimmed or dropped
			// the text (a planned host's serializer writes everything below it): then it becomes a text
			// mark of the nearest planned host above, which puts it back when it is restored
			out[p.comment_at] = '';
			if (text === null || decode(text) !== decode(was)) {
				for (let s = stack.length - 1; s >= 0; s--) {
					const a = stack[s].host;
					if (a === -1 || !plan.has(a)) continue;
					const ra = record.hosts.get(a);
					if (ra)
						out[p.comment_at] = `<!--og-t ${a}.${ra.text_next++} ${comment_json(decode(was))}-->`;
					break;
				}
			}
			return;
		}
		if (p.og === 't') {
			out[p.comment_at] =
				text !== null && decode(text) === decode(was)
					? ''
					: `<!--og-t ${p.k}.${p.i} ${comment_json(decode(was))}-->`;
			return;
		}
		out[p.comment_at] =
			text !== null && decode(text) === decode(was)
				? `<!--og-c ${p.k}.${p.i} t-->`
				: `<!--og-c ${p.k}.${p.i} t ${comment_json(decode(was))}-->`;
	};

	const emits = new Emits(html, stack);
	for (const tok = new Lexer(html, elements, emits); tok.next();) {
		if (tok.contested) break;
		// inside a head asset being lifted out of a document's body: nothing to rewrite until its end
		if (head_cut) {
			if (tok.t === 'end' && tok.name === head_cut.name && --head_cut.depth === 0) {
				const asset = html.slice(head_cut.start, tok.end);
				pos = tok.end;
				if (!head_keys.has(head_cut.key)) {
					head_keys.add(head_cut.key);
					head.push(asset);
				}
				head_cut = null;
			} else if (tok.t === 'start' && tok.name === head_cut.name) head_cut.depth++;
			continue;
		}
		if (pending_text && tok.t !== 'text') finish_text(null);
		if (tok.t === 'text') {
			if (pending_text) {
				out.push(html.slice(pos, tok.start));
				pos = tok.start;
				finish_text(html.slice(tok.start, tok.end));
			}
			continue;
		}
		if (tok.t === 'comment' && !tok.unclosed) {
			const at = comment_text_at(html, tok.start);
			if (html.startsWith('og-e ', at)) {
				const sp = html.indexOf(' ', at + 5);
				if (sp !== -1 && sp < tok.end) {
					const k = html.slice(at + 5, sp);
					let reader = -1;
					if (!(stack[stack.length - 1]?.hidden ?? false))
						for (let s = stack.length - 1; s >= 0 && !(stack[s].is_template ?? false); s--)
							if (plan.has(stack[s].host)) {
								reader = stack[s].host;
								break;
							}
					if (reader === -1) {
						out.push(html.slice(pos, at));
						pos = sp + 1;
					} else if (k === '-' || host_id(k) !== reader) {
						out.push(html.slice(pos, at + 5), String(reader));
						pos = sp;
					}
				}
				continue;
			}
			const is_c = html.startsWith('<!--og-c ', tok.start);
			if (!is_c && !html.startsWith('<!--og-t ', tok.start)) continue;
			const ref = plan.size
				? ref_at(html, tok.start + 9, comment_ref_end(html, tok.start, tok.end))
				: null;
			const k = ref?.k ?? -1;
			const i = ref?.i ?? -1;
			out.push(html.slice(pos, tok.start));
			pos = tok.end;
			if (is_c && html.startsWith(' c-->', tok.end - 5)) {
				out.push(plan.has(k) ? html.slice(tok.start, tok.end) : '');
				continue;
			}
			out.push(''); // filled by finish_text
			pending_text = { k, i, comment_at: out.length - 1, og: is_c ? 'c' : 't' };
			continue;
		}
		if (tok.t === 'start') {
			const name = tok.name;
			const head_attr = head_in(tok.start, tok.end);
			const attrs = (
				emits.attrs !== NO_ATTRS || !head_attr ? emits.attrs : parse_attrs(html, tok.name_end)
			) as Attr[];
			let has_og = false;
			let og_c: Attr | undefined;
			let og_h: Attr | undefined;
			let og_s = false;
			let host = -1;
			if (emits.marked) {
				const og = emits.og;
				has_og = og.has;
				og_c = og.c;
				og_h = og.h;
				og_s = og.s;
				host = og.host;
			}
			// a head asset in a document's body: lifted into the head (deduped by key)
			if (doc && head_attr && !has_og) {
				const key = attrs.find((a) => a.name === OG_HEAD)?.value;
				if (key !== undefined && (name === 'style' || name === 'link' || name === 'template')) {
					out.push(html.slice(pos, tok.start));
					pos = tok.start;
					if (name === 'link' || tok.self) {
						pos = tok.end;
						if (!head_keys.has(key)) {
							head_keys.add(key);
							head.push(html.slice(tok.start, tok.end));
						}
					} else head_cut = { start: tok.start, name, depth: 1, key };
					continue;
				}
			}
			const introduced = emits.introduced;
			const stand_in = emits.stand_in;
			const space = tok.space;
			if (elements.ignored) {
				if (og_c) {
					out.push(html.slice(pos, tok.start), rewrite_start(html, tok, attrs, OG_C, ''));
					pos = tok.end;
				}
				continue;
			}
			drop_to(stack, elements.cut);
			const up = stack[stack.length - 1];
			const t = template_kind(
				name,
				space,
				html,
				tok.name_end,
				parent_name(elements),
				up?.rooted ?? false
			);
			if (t === TEMPLATE_ROOT && up) up.rooted = true;
			const hidden = (up?.hidden ?? false) || t === TEMPLATE_PLAIN;
			// the rewrite (a tag without ogygia's marks has nothing to remove: no Set made for it)
			const remove = has_og ? new Set<string>() : NO_REMOVE;
			if (og_s) remove.add('og-s');
			// ONE attribute reset per element: a planned host's own (it honours og-keep) wins over its
			// reset as a tagged child of the host above (the same attributes, without og-keep)
			let reset: Record<string, string | null> | null = null;
			let planned_host = false;
			if (og_h) {
				const k = host;
				if (og_h.name === 'og-h' && record.hosts.has(k) && has_attr(attrs, 'og-shadow')) {
					plan.add(k);
					if (!hidden) shown++;
				}
				if (og_h.name === 'og-u' || !plan.has(k)) {
					remove.add(og_h.name);
					remove.add('og-shadow');
					remove.add('og-keep');
					remove.add('og-handoff');
				} else {
					planned_host = true;
					const keep = new Set(
						(attrs.find((a) => a.name === 'og-keep')?.value ?? '').split(HTML_SPACE).filter(Boolean)
					);
					reset = attr_diff(attrs, record.hosts.get(k)?.attrs ?? {}, keep);
				}
			}
			if (og_c) {
				const ref = plan.size ? child_ref(og_c.value) : null;
				const k = ref?.k ?? -1;
				if (!plan.has(k)) remove.add('og-c');
				// (a tagged child that is itself a host ogygia won't restore is server markup: its own runtime
				// adopts it by the attributes the render gave it — they are not Svelte's to reset)
				else if (!planned_host && og_h?.name !== 'og-u') {
					const was = record.hosts.get(k)?.children.get(ref!.i)?.attrs ?? {};
					reset = attr_diff(attrs, was, new Set());
				}
			}
			const add =
				reset || stand_in
					? `${reset ? ` og-r="${escape_amp_quot(JSON.stringify(reset))}"` : ''}${stand_in ? ` tag="${name}"` : ''}`
					: '';
			if (stand_in) {
				stand_ins++;
				if (!hidden) shown++;
			}
			if (remove.size || add || stand_in) {
				out.push(
					html.slice(pos, tok.start),
					rewrite_start(html, tok, attrs, remove, add, stand_in ? 'og-as' : undefined)
				);
				pos = tok.end;
			}
			if (elements.pushed)
				stack.push({
					as: stand_in ? name : undefined,
					host,
					next: 0,
					under: -1,
					introduced,
					hidden,
					is_template: t !== TEMPLATE_NONE
				});
			continue;
		}
		if (tok.t === 'end') {
			const name = tok.name;
			const k = elements.cut;
			// the end tag of a stand-in becomes `</og-as>`
			if (k < stack.length && stack[k].as === name) {
				out.push(html.slice(pos, tok.start), '</og-as>');
				pos = tok.end;
			}
			drop_to(stack, k);
			continue;
		}
	}
	if (pending_text) finish_text(null);
	out.push(html.slice(pos));
	// dev: every planned host's original children (restored exactly, so the browser can compare)
	let check: Record<string, string> | undefined;
	if (opts.dev) {
		for (const k of plan) {
			const rec = record.hosts.get(k);
			if (rec && rec.planned)
				(check ??= {})[k] = record.source.slice(rec.inner_start, rec.inner_end);
		}
	}
	return {
		html: out.join(''),
		planned: plan.size,
		stand_ins,
		shown,
		head,
		...(check ? { check } : {})
	};
}

/** A sheet a response declared with `usedBy`: the elements that need it in a shadow root. */
export interface UsedSheet {
	key: string;
	/** `'*'`: every planned host */
	all: boolean;
	tags: ReadonlySet<string>;
	classes: ReadonlySet<string>;
}

interface TreeFrame {
	owner: number;
	tree: boolean;
}

interface TreeHost {
	k: number;
	shadow: Attr;
	hits: Uint8Array;
}

/** One HTML whitespace character: what the parser splits attribute values and tags on (never a
 *  no-break space). */
export const HTML_SPACE: RegExp = /[ \t\n\f\r]/;

/**
 * Each planned host's `og-shadow` (a render's output, before {@link settle}) with the key of every
 * sheet in `used` it needs added, after its own, in `used`'s order: the sheets whose `usedBy` names
 * an element of its own tree (what the render put inside it, outside the children Svelte gave it
 * and outside another planned host's tree), and the `all` ones.
 */
export function with_used_sheets(html: string, used: readonly UsedSheet[]): string {
	const hosts: TreeHost[] = [];
	const stack: TreeFrame[] = [];
	const og_in = og_within(html);
	for (const tok = new Lexer(html); tok.next();) {
		if (tok.contested) break;
		if (tok.t === 'end') {
			drop_to(stack, tok.open.cut);
			continue;
		}
		if (tok.t !== 'start') continue;
		const name = tok.name;
		const open = tok.open;
		if (open.ignored) continue;
		drop_to(stack, open.cut);
		const parent = stack[stack.length - 1];
		const owner = parent ? parent.owner : -1;
		const has_og = og_in(tok.start, tok.end);
		let tree = owner !== -1 && parent.tree;
		const attrs = has_og || tree ? parse_attrs(html, tok.name_end) : NO_ATTRS;
		let og_h: Attr | undefined;
		let shadow: Attr | undefined;
		if (has_og)
			for (const a of attrs) {
				if (a.name === 'og-c' && tree && child_ref(a.value)?.k === hosts[owner].k) tree = false;
				else if (a.name === 'og-h') og_h ??= a;
				else if (a.name === 'og-shadow') shadow ??= a;
			}
		if (tree) need_sheets(name, attrs, used, hosts[owner].hits);
		let frame: TreeFrame = { owner, tree };
		const k = og_h && shadow ? host_id(og_h.value) : -1;
		if (k !== -1) {
			hosts.push({ k, shadow: shadow!, hits: new Uint8Array(used.length) });
			frame = { owner: hosts.length - 1, tree: true };
		}
		if (open.pushed) stack.push(frame);
	}
	const out: string[] = [];
	let pos = 0;
	for (const h of hosts) {
		const keys = h.shadow.value.split(HTML_SPACE).filter(Boolean);
		const before = keys.length;
		for (let u = 0; u < used.length; u++)
			if ((used[u].all || h.hits[u]) && !keys.includes(used[u].key)) keys.push(used[u].key);
		if (keys.length === before) continue;
		out.push(html.slice(pos, h.shadow.start), `og-shadow="${escape_amp_quot(keys.join(' '))}"`);
		pos = h.shadow.end;
	}
	if (pos === 0) return html;
	out.push(html.slice(pos));
	return out.join('');
}

function need_sheets(
	name: string,
	attrs: readonly Attr[],
	used: readonly UsedSheet[],
	hits: Uint8Array
): void {
	let classes: string[] | null = null;
	for (let u = 0; u < used.length; u++) {
		const s = used[u];
		if (hits[u] || s.all) continue;
		if (s.tags.has(name)) {
			hits[u] = 1;
			continue;
		}
		if (!s.classes.size) continue;
		classes ??= (attrs.find((a) => a.name === 'class')?.value ?? '').split(HTML_SPACE);
		for (const c of classes)
			if (s.classes.has(c)) {
				hits[u] = 1;
				break;
			}
	}
}

/** The dev check's payload: each planned Svelte-owned host's original children, by its id. */
export function check_script(check: Record<string, string>): string {
	return `<script type="application/ogygia-restore-check">${script_json(check)}</script>`;
}

/** Rewrite every host id in ogygia's marks through `map` (ids it lacks stay). */
export function remap(html: string, map: (id: number) => number | undefined): string {
	if (html.indexOf('og-') === -1) return html;
	const parts: string[] = [];
	let pos = 0;
	const move = (at: number, end: number, id: number, tail: string) => {
		const to = map(id);
		if (to === undefined || to === id) return;
		parts.push(html.slice(pos, at), String(to), tail);
		pos = end;
	};
	for (const at = new MarkupCursor(html); at.next();) {
		if (at.kind === 1)
			visit_attrs(html, at.ne, (ns, ne, vs, ve, vq) => {
				if (vq === -1 || ne - ns !== 4 || !is_id_mark(html, ns)) return;
				const v = decode(html.slice(vs, ve));
				const dot = (html.charCodeAt(ns + 3) | 32) === 99 ? v.indexOf('.') : v.length;
				if (dot === -1 || (dot < v.length && id_at(v, dot + 1, v.length) === -1)) return;
				const id = id_at(v, 0, dot);
				if (id !== -1) move(vs, ve, id, v.slice(dot));
			});
		else if (at.kind !== 0 && at.kind !== 2 && !at.unclosed && is_id_comment(html, at.start)) {
			const ref = ref_at(html, at.start + 9, comment_ref_end(html, at.start, at.end));
			if (ref) move(at.start + 9, html.indexOf('.', at.start + 9), ref.k, '');
		} else if (at.kind === 3 && !at.unclosed) {
			const from = comment_text_at(html, at.start) + 5;
			if (!html.startsWith('og-e ', from - 5)) continue;
			const sp = html.indexOf(' ', from);
			const id = sp === -1 || sp >= at.end ? -1 : id_at(html, from, sp);
			if (id !== -1) move(from, sp, id, '');
		}
	}
	if (pos === 0) return html;
	parts.push(html.slice(pos));
	return parts.join('');
}

function is_id_mark(html: string, at: number): boolean {
	if ((html.charCodeAt(at) | 32) !== 111 || (html.charCodeAt(at + 1) | 32) !== 103) return false;
	if (html.charCodeAt(at + 2) !== 45) return false;
	const c = html.charCodeAt(at + 3) | 32;
	return c === 104 || c === 117 || c === 99;
}

function is_id_comment(html: string, at: number): boolean {
	return html.startsWith('<!--og-c ', at) || html.startsWith('<!--og-t ', at);
}

/** The value of the attribute `name` on the start tag `html` opens with, its span, and where the
 *  tag's name ends. */
export function root_attr(
	html: string,
	name: string
): { start: number; end: number; value: string; name_end: number } | null {
	const at = new MarkupCursor(html);
	if (!at.next() || at.kind !== 1) return null;
	let found: { start: number; end: number; value: string; name_end: number } | null = null;
	visit_attrs(html, at.ne, (ns, ne, vs, ve, vq) => {
		if (found !== null || html.slice(ns, ne).toLowerCase() !== name) return;
		let end = ne;
		if (vq !== -1) end = vq === 0 ? ve : ve + 1;
		found = {
			start: ns,
			end,
			value: vq === -1 ? '' : html.slice(vs, ve),
			name_end: at.ne
		};
	});
	return found;
}

/** An element's marks renumbered from 0 in order of appearance, so the same element has the same
 *  bytes wherever it sits; `back` puts the ids it had on whatever a render returns. */
export class LocalMarks {
	readonly html: string;
	readonly #to_doc: Map<number, number> | null = null;

	constructor(html: string) {
		const to_local = new Map<number, number>();
		let moved = false;
		const local = remap(html, (id) => {
			let l = to_local.get(id);
			if (l === undefined) to_local.set(id, (l = to_local.size));
			if (l !== id) moved = true;
			return l;
		});
		if (!moved) {
			this.html = html;
			return;
		}
		const to_doc = new Map<number, number>();
		for (const [d, l] of to_local) to_doc.set(l, d);
		this.html = local;
		this.#to_doc = to_doc;
	}

	back(rendered: string): string {
		const to_doc = this.#to_doc;
		return to_doc === null ? rendered : remap(rendered, (id) => to_doc.get(id));
	}
}

/** The ids of the hosts ogygia restores (`og-h`) in `html`, quoted any way a serializer writes them;
 *  `context`: the open elements `html` is read inside, outermost first. */
export function restored_ids(html: string, context: readonly string[] = []): Set<number> {
	return restored_marks(html, context).hosts;
}

/** The marks of the hosts ogygia restores in `html`, as the browser reads them, in one walk: their
 *  ids (an element's first `og-h`), and their children's marks (an element's first `og-c`; an
 *  `og-c` or `og-t` comment) each as `og-c K.i` or `og-t K.n`. A mark whose ids break the one id
 *  rule names nothing, and is in neither set. `context` and `form`: the open elements `html` is read
 *  inside, outermost first, and whether a form is open there. */
export function restored_marks(
	html: string,
	context: readonly string[] = [],
	form = false
): { hosts: Set<number>; children: Set<string> } {
	const hosts = new Set<number>();
	const all: { kind: string; k: number; i: number }[] = [];
	if (html.indexOf('og-') === -1) return { hosts, children: new Set() };
	for (const at = new MarkupCursor(html, new OpenElements(context, form)); at.next();)
		if (at.contested) break;
		else if (at.kind === 1 && !at.open.ignored) {
			let h = true;
			let c = true;
			visit_attrs(html, at.ne, (ns, ne, vs, ve, vq) => {
				if (ne - ns !== 4 || !is_id_mark(html, ns)) return;
				const which = html.charCodeAt(ns + 3) | 32;
				if (which === 104 && h) {
					h = false;
					const id = vq === -1 ? -1 : host_id(decode(html.slice(vs, ve)));
					if (id !== -1) hosts.add(id);
				} else if (which === 99 && c) {
					c = false;
					const ref = vq === -1 ? null : child_ref(decode(html.slice(vs, ve)));
					if (ref !== null) all.push({ kind: 'og-c', k: ref.k, i: ref.i });
				}
			});
		} else if (at.kind !== 0 && at.kind !== 2 && !at.unclosed && is_id_comment(html, at.start)) {
			const ref = ref_at(html, at.start + 9, comment_ref_end(html, at.start, at.end));
			if (ref !== null)
				all.push({ kind: html.slice(at.start + 4, at.start + 8), k: ref.k, i: ref.i });
		}
	const children = new Set<string>();
	for (const m of all) if (hosts.has(m.k)) children.add(`${m.kind} ${m.k}.${m.i}`);
	return { hosts, children };
}

/**
 * The whole server round trip for one piece of markup: mark → the app's transform → settle. Kit-free
 * (exported from `@ogygia/rewrite` for tests that harvest markup and run a transform over it).
 */
export async function transformMarkup(
	html: string,
	transform: (html: string) => string | Promise<string>,
	opts: { kind?: TransformKind; csr?: boolean; dev?: boolean } = {}
): Promise<Settled> {
	const kind = opts.kind ?? 'region';
	const marked = mark(html, kind, !!opts.csr);
	if (!marked) {
		const out = await transform(html);
		return { html: out, planned: 0, stand_ins: 0, shown: 0, head: [] };
	}
	return settle(await transform(marked.html), marked.record, { dev: opts.dev });
}

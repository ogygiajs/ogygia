import {
	MarkupCursor,
	OpenElements,
	SCRIPT_RUN,
	ScriptCut,
	tag_cut
} from '@ogygia/core/internal/instruments';
import { bug } from 'anumana/code';
import {
	ascii_lower,
	custom_name,
	near,
	region_of,
	TEMPLATE_ROOT,
	template_kind
} from './reversible.ts';

/** Which element names a rewrite takes: a tag prefix, a list of tags, or a test on the name. */
export type MatchSpec = string | readonly string[] | ((name: string) => boolean);

/** A compiled {@link MatchSpec}: the test on a lower-case name, the strings a chunk must hold for
 *  any element to match (`null`: no such strings, every chunk is read), and the search for them in
 *  any letter case, as the browser reads a tag's name. */
export interface Matcher {
	test: (name: string) => boolean;
	needles: readonly string[] | null;
	find: RegExp | null;
}

const MAX_NEEDLES = 8;

function find_of(needles: readonly string[] | null): RegExp | null {
	if (needles === null) return null;
	if (needles.length === 0) return /(?!)/;
	const alts: string[] = [];
	for (const n of needles) alts.push(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
	return new RegExp(alts.join('|'), 'i');
}

export function matcher(spec: MatchSpec): Matcher {
	if (typeof spec === 'function') return { test: spec, needles: null, find: null };
	if (typeof spec === 'string') {
		const prefix = ascii_lower(spec);
		const needles = [`<${prefix}`];
		return { test: (name) => name.startsWith(prefix), needles, find: find_of(needles) };
	}
	const names = new Set(spec.map(ascii_lower));
	const needles = names.size <= MAX_NEEDLES ? [...names].map((n) => `<${n}`) : null;
	return { test: (name) => names.has(name), needles, find: find_of(needles) };
}

export function union(matchers: readonly Matcher[]): Matcher {
	if (matchers.length === 1) return matchers[0];
	let needles: string[] | null = [];
	for (const m of matchers) {
		if (m.needles === null || needles === null) needles = null;
		else needles.push(...m.needles);
	}
	if (needles !== null && needles.length > MAX_NEEDLES) needles = null;
	return { test: (name) => matchers.some((m) => m.test(name)), needles, find: find_of(needles) };
}

function test_name(m: Matcher, name: string): boolean | string {
	try {
		return m.test(name);
	} catch (thrown) {
		return `its match test threw on <${name}>: ${thrown instanceof Error ? thrown.message : String(thrown)}`;
	}
}

/** What a response's earlier chunks leave for the next one to be read in. */
export interface ScanState {
	in_body: boolean;
	/** the page's open elements, as the browser keeps them */
	elements: OpenElements;
	/** where in the page the walk became contested (`''`: it has not) */
	contested_at: string;
	/** where in the page the browser's elements last began to stand apart from the model's */
	doubt_at: string;
	/** how many such doubts the walk has seen begin */
	doubts: number;
	/** per open element, what it is to the scan (`K_*`: a region, an island, a template, a
	 *  declarative shadow root) */
	kinds: number[];
	/** per open element, the context that ends with it, built only up to where a span asked */
	contexts: Context[];
	/** how many of `contexts`, from the outermost, still hold the open elements */
	linked: number;
	/** per open region, outermost first, whether it is an island */
	islands: boolean[];
	/** per open region, outermost first, its fingerprint ('' when it has none) */
	fps: string[];
	/** how many open elements are templates, declarative shadow roots, plain templates */
	templates: number;
	shadows: number;
	inert: number;
	/** a matched element still open at the end of the last chunk, the height of the open elements
	 *  with it, and why its match test threw, if it did */
	open: {
		name: string;
		height: number;
		failed: string | null;
	} | null;
	/** chunks with no match not read yet: read only when a later chunk has one */
	pending: string[];
	/** the end of the last chunk read that its own markup left open (a tag, a comment, a raw-text
	 *  element): read again in front of the next chunk, so it reads as the browser does */
	carry: string;
}

const OWN_ROOT =
	' a declarative shadow root of its own (a <template shadowrootmode> the browser attaches to it), which a render would empty';

const K_REGION = 1;
const K_ISLAND = 2;
const K_TEMPLATE = 4;
const K_SHADOW = 8;
const K_PLAIN = 16;
const K_ROOTED = 32;

export function scan_state(
	region: boolean,
	context: Context = Context.NONE,
	form = false
): ScanState {
	return {
		in_body: region,
		elements: new OpenElements(context.names(), form),
		contested_at: '',
		doubt_at: '',
		doubts: 0,
		kinds: Array.from({ length: context.depth }, () => 0),
		contexts: context.chain(),
		linked: context.depth,
		islands: [],
		fps: [],
		templates: 0,
		shadows: 0,
		inert: 0,
		open: null,
		pending: [],
		carry: ''
	};
}

function keep(state: ScanState, k: number): void {
	const kinds = state.kinds;
	if (state.linked > k) state.linked = k;
	while (kinds.length > k) {
		const kind = kinds.pop()!;
		if (kind === 0) continue;
		if ((kind & K_REGION) !== 0) {
			state.islands.pop();
			state.fps.pop();
		}
		if ((kind & K_TEMPLATE) !== 0) state.templates--;
		if ((kind & K_SHADOW) !== 0) state.shadows--;
		if ((kind & K_PLAIN) !== 0) state.inert--;
	}
}

function opened(state: ScanState, kind: number, fp: string): void {
	state.kinds.push(kind);
	if ((kind & K_REGION) !== 0) {
		state.islands.push((kind & K_ISLAND) !== 0);
		state.fps.push(fp);
	}
	if ((kind & K_TEMPLATE) !== 0) state.templates++;
	if ((kind & K_SHADOW) !== 0) state.shadows++;
	if ((kind & K_PLAIN) !== 0) state.inert++;
}

/**
 * The open elements around a point, outermost first, as a chain: each links to the context around
 * it, so a span keeps its context at no cost, and only a reader that needs the list builds it.
 */
export class Context {
	static readonly NONE: Context = new Context('', null);
	readonly name: string;
	readonly up: Context | null;
	readonly depth: number;
	constructor(name: string, up: Context | null) {
		this.name = name;
		this.up = up;
		this.depth = up === null ? 0 : up.depth + 1;
	}

	/** The open elements' names, outermost first. */
	names(): string[] {
		const out: string[] = Array.from({ length: this.depth });
		if (this.up === null) return out;
		out[this.depth - 1] = this.name;
		for (let c = this.up; c.up !== null; c = c.up) out[c.depth - 1] = c.name;
		return out;
	}

	/** Each open element's context, outermost first. */
	chain(): Context[] {
		const out: Context[] = Array.from({ length: this.depth });
		if (this.up === null) return out;
		out[this.depth - 1] = this;
		for (let c = this.up; c.up !== null; c = c.up) out[c.depth - 1] = c;
		return out;
	}
}

function context_at(state: ScanState, n: number): Context {
	const contexts = state.contexts;
	const elements = state.elements;
	for (let i = state.linked; i < n; i++)
		contexts[i] = new Context(
			elements.name_at(i),
			around(elements, i, i === 0 ? Context.NONE : contexts[i - 1])
		);
	if (state.linked < n) state.linked = n;
	return around(elements, n, n === 0 ? Context.NONE : contexts[n - 1]);
}

function around(elements: OpenElements, i: number, up: Context): Context {
	let c = up;
	for (const name of elements.reopened(i)) c = new Context(name, c);
	return c;
}

function island_around(state: ScanState, csr: boolean): boolean {
	const islands = state.islands;
	return islands.length === 0 ? csr && !state.elements.body_ended : islands[islands.length - 1];
}

const NONE: Matcher = { test: () => false, needles: [], find: find_of([]) };

/** Elements whose children are text to the parser: a mark inside one is never a tag. */
export const RAW_TEXT: ReadonlySet<string> = new Set([
	'script',
	'style',
	'textarea',
	'title',
	'xmp',
	'iframe',
	'noembed',
	'noframes',
	'noscript',
	'plaintext'
]);

/** One outermost matched element of a chunk: its span, its name, and whether it sits in
 *  Svelte-owned markup. */
export interface Span {
	start: number;
	end: number;
	name: string;
	owned: boolean;
	/** the page's open elements around it, outermost first */
	context: Context;
	/** the page keeps a form it saw (see `OpenElements.form`) */
	form: boolean;
	/** it sits in a declarative shadow root the page opened */
	shadow: boolean;
	/** it sits in a `<template>`, by the same count the chunk's free points read */
	template: boolean;
	/** it sits in a plain template's content, which the browser keeps inert: no restore reaches it */
	inert: boolean;
	/** the fingerprint of the outermost region around it that has one ('' outside every region):
	 *  the owner of the head sheets it asks for */
	owner: string;
	/** it opened after the page's body ended: a restore for what it restores cannot wait in front of
	 *  `</body>` */
	late: boolean;
	/** why the match test threw on its name: it is not rendered, and fails with this reason */
	failed: string | null;
}

/** A matched element a chunk boundary cuts: its name, and why its match test failed, if it threw. */
export interface Split {
	name: string;
	failed: string | null;
}

export interface Scanned {
	spans: Span[];
	/** the matched elements a chunk boundary cuts that this chunk says: one whose start tag the last
	 *  chunk cut, and one the chunk ends inside that started in it */
	splits: Split[];
	/** the chunk ends where a script may go: outside every region, matched element, template,
	 *  svg or math, and outside any tag, comment or raw text (`false` when it was not read) */
	safe: boolean;
	/** each point where the chunk leaves its last open template (right after that `</template>`),
	 *  in order: where the document applies a sheet again */
	frees: number[];
	/** matched elements left as they are: the browser may read the markup around them apart from
	 *  the scan */
	refused: Refused[];
}

/** A matched element left as it is, and why. */
export interface Refused {
	name: string;
	failed: string;
}

const NOTHING: Scanned = { spans: [], splits: [], safe: false, frees: [], refused: [] };

/** May this chunk hold a match? A few native searches: a chunk that answers no is not read until a
 *  later chunk has one (what it opened or closed then decides that chunk's reading). */
export function may_match(html: string, m: Matcher, state: ScanState): boolean {
	if (state.open !== null) return true;
	if (m.find === null) return html.indexOf('-') !== -1;
	if (m.find.test(html)) return true;
	const pending = state.pending;
	if (pending.length === 0) return false;
	let reach = 0;
	for (const n of m.needles ?? []) if (n.length - 1 > reach) reach = n.length - 1;
	let before = '';
	for (let i = pending.length - 1; i >= 0 && before.length < reach; i--)
		before = pending[i] + before;
	const edge = `${before.slice(-reach)}${html.slice(0, reach)}`;
	return m.find.test(edge);
}

/**
 * The outermost elements of `html` that `m` matches, read as the browser reads them, continuing
 * from `state` (updated for the next chunk). In a document, an element counts from `<body` on.
 * `csr`: the body is Svelte's (a Kit-hydrated page), lakes and holes aside.
 */
export function scan(
	html: string,
	m: Matcher,
	state: ScanState,
	csr: boolean,
	force = false
): Scanned {
	if (!force && state.carry === '' && !may_match(html, m, state)) {
		state.pending.push(html);
		return NOTHING;
	}
	if (state.pending.length) {
		const skipped = state.pending;
		state.pending = [];
		for (const s of skipped) read(s, NONE, state, csr);
	}
	return read(html, m, state, csr);
}

function read(chunk: string, m: Matcher, state: ScanState, csr: boolean): Scanned {
	const offset = state.carry.length;
	const html = offset ? `${state.carry}${chunk}` : chunk;
	state.carry = '';
	const spans: Span[] = [];
	let open = state.open;
	let start = bug('split_found_later') && open !== null ? 0 : -1;
	let span_doubts = -1;
	let owned = false;
	let carry_from = -1;
	let comment = false;
	let raw_from = -1;
	let raw_body = -1;
	let raw_name = '';
	let context = Context.NONE;
	let form = false;
	let shadow = false;
	let template = false;
	let inert = false;
	let owner = '';
	let late = false;
	const frees: number[] = [];
	const refused: Refused[] = [];
	const elements = state.elements;
	for (const at = new MarkupCursor(html, elements, null, true); at.next();) {
		if (elements.doubts !== state.doubts && at.kind !== 0) {
			state.doubts = elements.doubts;
			state.doubt_at = near(html, at.end);
		}
		if (elements.contested !== '' && state.contested_at === '')
			state.contested_at = near(html, at.end);
		carry_from = -1;
		if (at.kind === 0 && at.raw) carry_from = raw_from;
		else if (at.kind === 0 && at.end === html.length) carry_from = tag_cut(html, at.start, at.end);
		else if (at.kind === 2) raw_from = -1;
		else if (at.unclosed) carry_from = at.start;
		comment = at.kind === 3;
		if (at.kind !== 1 && at.kind !== 2) continue;
		const templates = state.templates;
		keep(state, elements.cut);
		if (templates > 0 && state.templates === 0) frees.push(at.end - offset);
		if (elements.taken_out !== -1 && state.linked > elements.taken_out)
			state.linked = elements.taken_out;
		if (open !== null && elements.cut < open.height) {
			const own = at.kind === 2 && at.name === open.name && elements.cut === open.height - 1;
			if (start !== -1 && elements.contested !== '')
				refused.push({
					name: open.name,
					failed: contested_why(state)
				});
			else if (
				start !== -1 &&
				(bug('began_while_open_ignored')
					? elements.doubt !== -1
					: span_doubts !== elements.doubts || elements.doubt !== -1)
			)
				refused.push({
					name: open.name,
					failed: `the browser may build the elements around it differently from ogygia, at ${state.doubt_at}: ${elements.doubt_why}`
				});
			else if (start !== -1)
				spans.push({
					start,
					end: own ? at.end : at.start,
					name: open.name,
					owned,
					context,
					form,
					shadow,
					template,
					inert,
					owner,
					late,
					failed: own
						? open.failed
						: (open.failed ?? `the <${open.name}> has no end tag of its own`)
				});
			open = null;
			start = -1;
		}
		if (at.kind === 2) continue;
		const name = at.name;
		let kind = 0;
		let fp = '';
		if (
			at.space !== false &&
			open === null &&
			elements.contested !== '' &&
			state.in_body &&
			custom_name(name) &&
			test_name(m, name) !== false
		)
			refused.push({
				name,
				failed: contested_why(state)
			});
		if (at.space === false) {
			if (RAW_TEXT.has(name)) {
				carry_from = raw_from = at.start;
				raw_body = at.end;
				raw_name = name;
			}
			if (open !== null && name === 'template' && elements.pushed) {
				const up = elements.cut - 1;
				const host = elements.name_at(up);
				const own = up === open.height - 1;
				if (
					(own || (custom_name(host) && test_name(m, host) === true)) &&
					template_kind(name, false, html, at.ne, host, false) === TEMPLATE_ROOT
				) {
					if (start !== -1)
						refused.push({
							name: open.name,
							failed: `${own ? 'it has' : `a <${host}> inside it has`}${OWN_ROOT}`
						});
					open = null;
					start = -1;
				}
			}
			if (open === null) {
				if (name === 'template') {
					const cut = elements.cut;
					const rooted = cut > 0 && (state.kinds[cut - 1] & K_ROOTED) !== 0;
					const host = cut > 0 ? elements.name_at(cut - 1) : undefined;
					const t = template_kind(name, false, html, at.ne, host, rooted);
					if (t === TEMPLATE_ROOT) {
						if (cut > 0) state.kinds[cut - 1] |= K_ROOTED;
						kind = K_TEMPLATE | K_SHADOW;
					} else kind = K_TEMPLATE | K_PLAIN;
				} else if (name === 'body') state.in_body = true;
				else if (name === 'ogygia-region') {
					const region = region_of(html, at.ne);
					kind = K_REGION | (region.island ? K_ISLAND : 0);
					fp = region.fp;
				}
				const taken = state.in_body && custom_name(name) ? test_name(m, name) : false;
				if (taken !== false && elements.pushed) {
					open = {
						name,
						height: elements.height,
						failed: taken === true ? null : taken
					};
					start = at.start;
					span_doubts = elements.doubt === -1 ? elements.doubts : -1;
					owned = island_around(state, csr);
					context = context_at(state, elements.cut);
					form = elements.form;
					shadow = state.shadows > 0;
					template = state.templates > 0;
					inert = state.inert > 0;
					owner = state.fps.find((f) => f !== '') ?? '';
					late = elements.body_ended;
				}
			}
		}
		if (elements.pushed) opened(state, kind, fp);
	}
	state.open = open;
	if (carry_from === -1) state.carry = '';
	else if (comment) state.carry = bug('carry_dropped') ? '' : comment_carry(html, carry_from);
	else if (carry_from === raw_from) state.carry = raw_carry(html, raw_from, raw_body, raw_name);
	else state.carry = html.slice(carry_from);
	const safe =
		(bug('safe_in_comment') ? carry_from === -1 || comment : carry_from === -1) &&
		open === null &&
		state.islands.length === 0 &&
		!elements.foreign_open &&
		state.templates === 0;
	const splits: Split[] = [];
	const own: Span[] = [];
	for (const s of spans)
		if (s.start >= offset) own.push({ ...s, start: s.start - offset, end: s.end - offset });
		else splits.push({ name: s.name, failed: s.failed });
	if (open !== null && start !== -1) splits.push({ name: open.name, failed: open.failed });
	return { spans: own, splits, safe, frees, refused };
}

function contested_why(state: ScanState): string {
	return `the browser may read the page around it differently from ogygia, at ${state.contested_at}: ${state.elements.contested}`;
}

/** What of a comment left open at `at` the next chunk needs to find its end: a comment's opener and
 *  last three characters (`--!` before a `>`), past the opener's own `<!-->` and `<!--->`; a bogus
 *  comment's or a doctype's opener alone once it cannot still become a comment, an end tag or a
 *  CDATA section (`<![CDATA[`, read as one in SVG and MathML), as each ends at the first `>`. */
function comment_carry(html: string, at: number): string {
	const n = html.length - at;
	if (html.startsWith('<!--', at)) return n < 9 ? html.slice(at) : `<!-- ${html.slice(-3)}`;
	if (n < 9 && html.startsWith('<![', at)) return html.slice(at);
	return n < 4 ? html.slice(at) : `${html.slice(at, at + 2)}?`;
}

const SCRIPT_STATES: readonly string[] = ['', '<!-- ', '<!--<script>'];

function raw_carry(html: string, from: number, body: number, name: string): string {
	const want = html.length - (name === 'script' ? SCRIPT_RUN : name.length + 3);
	if (want <= body) return html.slice(from);
	if (name !== 'script') return `${html.slice(from, body)}${html.slice(want)}`;
	const cut = new ScriptCut(html, body, want);
	return `${html.slice(from, body)}${SCRIPT_STATES[cut.state]}${html.slice(cut.at)}`;
}

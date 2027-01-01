/**
 * THE TAG WALK: how ogygia reads server HTML as text, the way a browser does. Quoted values may
 * hold `>` and the other quote, a comment is skipped, a raw-text element's text holds no tag, and a
 * tag name matches whole. Every HTML reader in ogygia is a view over this one walk.
 *
 * Its own module, apart from the vocabulary (./wire-markup.ts, which re-exports it): the boot reads
 * the vocabulary (its markers, and `rule_markup_known`), and only the lazy chunks and the server
 * walk HTML, so the two never share a chunk the boot has to fetch (palaestra e2e/lazy-chunks.spec.ts).
 */

import {
	ATTRS_HIDDEN,
	ATTRS_HTML,
	ATTRS_MARK,
	is_formatting,
	OpenElements,
	type Space
} from './open-elements.ts';

export {
	ATTRS_HIDDEN,
	ATTRS_HTML,
	ATTRS_MARK,
	IMPLIED_CLOSERS,
	is_formatting,
	OpenElements,
	type Space
} from './open-elements.ts';

/** One tag `tags()` found: where it starts and ends in the HTML, and its attributes (names as the
 *  browser keeps them: ASCII letters in lower case, the rest as written; a bare attribute's value
 *  `''`). `attr(name)` reads one attribute without building
 *  `attrs`; `attrs` is read once, on first use. */
export interface FoundTag {
	readonly start: number;
	readonly end: number;
	/** Where a walk goes on after this tag: past its text when it opens a raw-text element (a
	 *  script, a style…, whose text holds no tag), else `end`; `html.length` when that text never
	 *  closes. `next_tag(html, name, t.next)` is the next tag after `t`. */
	readonly next: number;
	readonly attrs: Map<string, string>;
	/** One attribute's value (`''` when bare; the first one wins), or undefined. `name` in lower case. */
	attr(name: string): string | undefined;
}

// ── THE WALK ────────────────────────────────────────────────────────────────────────────────────
// One tokenizer walk over HTML text, the browser's data state: comments (`<!-->`, `<!--->` and `--!>`
// end one too), bogus comments (`<!x …>`, `<?x …>`, CDATA, `</ …>`), end tags (their quoted values
// read, so a `>` inside one does not end it), and start tags, after which a raw-text element's text
// (script with its `<!--` escapes, style, textarea, title, xmp, iframe, noembed, noframes, noscript;
// plaintext to the end) holds no tag. Every reader below is a view over it. Pinned against parse5 by
// test/wire-markup-differential.test.ts.

/** HTML's whitespace inside a tag: tab, LF, FF, CR, space (NaN, past the end, is not). */
function is_space(c: number): boolean {
	return c === 32 || c === 9 || c === 10 || c === 12 || c === 13;
}

/** `[A-Za-z]`: what starts a tag name (`<3` and `< p` are text). */
function is_letter(c: number): boolean {
	return (c >= 97 && c <= 122) || (c >= 65 && c <= 90);
}

/** Where a tag name that starts at `from` ends (whitespace, `/`, `>` or the end). */
function name_end(html: string, from: number): number {
	let j = from;
	for (; ; j++) {
		const c = html.charCodeAt(j);
		// (a name's letters, digits and `-` are all past `>`: one test each)
		if (c > 62) continue;
		// (`c !== c`: NaN, the end of the input)
		if (c === 62 || c === 47 || c === 32 || c === 9 || c === 10 || c === 12 || c === 13 || c !== c)
			return j;
	}
}

/** `html[from, to)`, a tag or attribute name, as the browser keeps it: its ASCII letters in lower
 *  case, every other character as written (`toLowerCase()` would fold `Ä` too, #1115). */
function name_of(html: string, from: number, to: number): string {
	const name = html.slice(from, to);
	for (let k = from; k < to; k++) {
		const c = html.charCodeAt(k);
		if (c >= 65 && c <= 90) return name.replace(/[A-Z]+/g, (up) => up.toLowerCase());
	}
	return name;
}

/** Is `html[from, to)` the lower-case ASCII `name`, in any case? */
function name_is(html: string, from: number, to: number, name: string): boolean {
	if (to - from !== name.length) return false;
	for (let k = 0; k < name.length; k++) {
		let c = html.charCodeAt(from + k);
		if (c >= 65 && c <= 90) c += 32;
		if (c !== name.charCodeAt(k)) return false;
	}
	return true;
}

/** The raw-text element named `html[from, to)`, or null: the elements whose text the tokenizer
 *  reads raw, up to their own end tag (script, style, textarea, title, xmp, iframe, noembed,
 *  noframes, noscript, plaintext), told apart by their first letter, then their length. */
function raw_name(html: string, from: number, to: number, foreign = false): string | null {
	switch (html.charCodeAt(from) | 32) {
		case 115 /* s */:
			if (name_is(html, from, to, 'script')) return 'script';
			if (name_is(html, from, to, 'style')) return 'style';
			return foreign && name_is(html, from, to, 'svg') ? 'svg' : null;
		case 109:
			return foreign && name_is(html, from, to, 'math') ? 'math' : null;
		case 116 /* t */:
			if (name_is(html, from, to, 'title')) return 'title';
			return name_is(html, from, to, 'textarea') ? 'textarea' : null;
		case 120 /* x */:
			return name_is(html, from, to, 'xmp') ? 'xmp' : null;
		case 105 /* i */:
			return name_is(html, from, to, 'iframe') ? 'iframe' : null;
		case 110 /* n */:
			if (name_is(html, from, to, 'noscript')) return 'noscript';
			if (name_is(html, from, to, 'noembed')) return 'noembed';
			return name_is(html, from, to, 'noframes') ? 'noframes' : null;
		case 112 /* p */:
			return name_is(html, from, to, 'plaintext') ? 'plaintext' : null;
		default:
			return null;
	}
}

/** Does `</name` (any case) followed by whitespace, `/` or `>` start at `at`? */
function closes(html: string, at: number, name: string): boolean {
	if (html.charCodeAt(at) !== 60 || html.charCodeAt(at + 1) !== 47) return false;
	const end = at + 2 + name.length;
	if (!name_is(html, at + 2, end, name)) return false;
	const c = html.charCodeAt(end);
	return c === 62 || c === 47 || is_space(c);
}

type ScriptRun = (from: number, to: number, next: number) => boolean;

/** Where the `</script` that ends a script's text (from `from`) begins (-1: none), by the
 *  tokenizer's script-data states: after `<!--` the text is ESCAPED until `-->`, and an escaped
 *  `<script` opens a DOUBLE-ESCAPED run where `</script` does not end the script. */
function script_close(html: string, from: number): number {
	return script_walk(html, from, null);
}

function opens_script(html: string, at: number): boolean {
	const c = html.charCodeAt(at + 7);
	return (
		(c === 47 || c === 62 || c === 32 || c === 9 || c === 10 || c === 12 || c === 13) &&
		html.slice(at + 1, at + 7).toLowerCase() === 'script'
	);
}

function script_walk(html: string, from: number, run: ScriptRun | null): number {
	let i = from;
	for (;;) {
		const lt = html.indexOf('<', i);
		if (lt === -1) return -1;
		if (closes(html, lt, 'script')) return lt;
		if (!html.startsWith('<!--', lt)) {
			i = lt + 1;
			continue;
		}
		if (run !== null && run(lt, lt + 4, 1)) return -1;
		// escaped (the `--` of `<!--` already read, so `<!-->` ends it at once)
		let j = lt + 2;
		let dash = html.indexOf('-->', j);
		for (;;) {
			if (dash !== -1 && dash < j) dash = html.indexOf('-->', j);
			const open = html.indexOf('<', j);
			if (open === -1 || (dash !== -1 && dash < open)) {
				if (dash === -1) return -1;
				if (run !== null && run(dash, dash + 3, 0)) return -1;
				i = dash + 3;
				break;
			}
			if (closes(html, open, 'script')) return open;
			if (!opens_script(html, open)) {
				j = open + 1;
				continue;
			}
			const ne = open + 7;
			if (run !== null && run(open, ne, 2)) return -1;
			// double escaped: `-->` returns to script data, `</script` to escaped
			let k = ne;
			let back = -1;
			for (;;) {
				if (dash !== -1 && dash < k) dash = html.indexOf('-->', k);
				const d = dash;
				const c = html.indexOf('</', k);
				if (d === -1 && c === -1) return -1;
				if (c !== -1 && (d === -1 || c < d)) {
					if (closes(html, c, 'script')) {
						if (run !== null && run(c, c + SCRIPT_RUN, 1)) return -1;
						j = c + 8;
						break;
					}
					k = c + 2;
					continue;
				}
				if (run !== null && run(d, d + 3, 0)) return -1;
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

/** The longest run that moves a script's text from one state to another: `</script` and the
 *  character after it. */
export const SCRIPT_RUN = 9;

/**
 * Where the text of a script left open at the end of `html` (its text from `from`) can be cut, at
 * or before `want`, and read on from the state it was in there: the state each run that starts
 * before `want` leaves, cut at `want`, or, when `want` falls inside a run (or runs that share
 * characters, as `<!-->` does), where the first of them starts.
 */
export class ScriptCut {
	/** where to cut */
	at: number;
	/** the script-data state at the cut: 0 data, 1 escaped, 2 double escaped */
	state = 0;
	readonly #want: number;
	#from = -1;
	#to = -1;
	#before = 0;

	constructor(html: string, from: number, want: number) {
		this.#want = want;
		script_walk(html, from, this.#run);
		const inside = this.#to > want;
		this.at = inside ? this.#from : want;
		if (inside) this.state = this.#before;
	}

	readonly #run = (from: number, to: number, next: number): boolean => {
		if (from >= this.#want) return true;
		if (from < this.#to) {
			if (to > this.#to) this.#to = to;
		} else {
			this.#from = from;
			this.#to = to;
			this.#before = this.state;
		}
		this.state = next;
		return false;
	};
}

/** Where the end tag that closes the raw text of `raw` (from `from`) starts (-1: never). */
function raw_close(html: string, from: number, raw: string): number {
	if (raw === 'script') return script_close(html, from);
	if (raw === 'plaintext') return -1;
	for (let at = html.indexOf('</', from); at !== -1; at = html.indexOf('</', at + 2))
		if (closes(html, at, raw)) return at;
	return -1;
}

/** What `read_attrs` hands each attribute: its name's span and its value's (`vq` the quote's char
 *  code, 0 when unquoted, -1 when bare: no `=`). */
type AttrSink = (ns: number, ne: number, vs: number, ve: number, vq: number) => boolean | void;

/**
 * Read a tag's attributes from `j` (just past its name) to its `>`, handing each to `sink` (which
 * may stop the read by returning true). Returns the index just past the `>`, or -1 when the input
 * ends inside the tag (the browser drops it): a quoted value may hold `>` and the other quote; an
 * unquoted one ends at whitespace or `>`; a name's first character may be `=`.
 */
function read_attrs(html: string, j: number, sink: AttrSink | null): number {
	const n = html.length;
	// (whitespace tested in line, the space first: a call per character is the read's dearest step)
	for (;;) {
		let c = html.charCodeAt(j);
		while (c === 32 || c === 47 || (c <= 13 && c >= 9 && c !== 11)) c = html.charCodeAt(++j);
		if (j >= n) return -1;
		if (c === 62) return j + 1;
		const ns = j++;
		for (; ; j++) {
			c = html.charCodeAt(j);
			// (a name's letters are all past `>`: one test each; `c !== c` is NaN, the end)
			if (c > 62) continue;
			if (
				c === 61 ||
				c === 32 ||
				c === 62 ||
				c === 47 ||
				c !== c ||
				(c <= 13 && c >= 9 && c !== 11)
			)
				break;
		}
		const ne = j;
		while (c <= 32 && is_space(c)) c = html.charCodeAt(++j);
		let vs = j;
		let ve = j;
		let vq = -1;
		if (c === 61 /* = */) {
			vq = 0;
			c = html.charCodeAt(++j);
			while (c <= 32 && is_space(c)) c = html.charCodeAt(++j);
			if (c === 34 || c === 39) {
				const close = html.indexOf(c === 34 ? '"' : "'", j + 1);
				if (close === -1) return -1;
				vq = c;
				vs = j + 1;
				ve = close;
				j = close + 1;
			} else {
				vs = j;
				for (; j < n; j++) {
					c = html.charCodeAt(j);
					if (c <= 62 && (c === 62 || c === 32 || (c <= 13 && c >= 9 && c !== 11))) break;
				}
				ve = j;
			}
		}
		if (sink !== null && sink(ns, ne, vs, ve, vq) === true) return -2;
	}
}

/** Where the tag whose name ends at `ne` ends (-1: the input ends inside it): just past the name
 *  when it ends at the `>` (an end tag, a tag with no attributes), else past its attributes. (Read
 *  a character at a time, not searched for: Heisenbench counts a search's start as dearer than most
 *  names, #1037.) */
function tag_end(html: string, ne: number): number {
	return html.charCodeAt(ne) === 62 ? ne + 1 : read_attrs(html, ne, null);
}

class Tag implements FoundTag {
	readonly start: number;
	readonly end: number;
	readonly next: number;
	readonly #html: string;
	/** just past the tag's name: where its attributes start */
	readonly #after: number;
	#all: Map<string, string> | null = null;
	constructor(start: number, end: number, next: number, html: string, after: number) {
		this.start = start;
		this.end = end;
		this.next = next;
		this.#html = html;
		this.#after = after;
	}

	get attrs(): Map<string, string> {
		if (this.#all !== null) return this.#all;
		const all = new Map<string, string>();
		const html = this.#html;
		read_attrs(html, this.#after, (ns, ne, vs, ve) => {
			const name = name_of(html, ns, ne);
			if (!all.has(name)) all.set(name, html.slice(vs, ve));
		});
		return (this.#all = all);
	}

	attr(name: string): string | undefined {
		if (this.#all !== null) return this.#all.get(name);
		const html = this.#html;
		let out: string | undefined;
		read_attrs(html, this.#after, (ns, ne, vs, ve) => {
			if (!name_is(html, ns, ne, name)) return;
			out = html.slice(vs, ve);
			return true;
		});
		return out;
	}
}

/** The walk's last token (one record, read synchronously right after `step`). */
const TOKEN = {
	/** 1: a start tag, 2: an end tag, 3: a comment (only when `step` is asked for them). */
	kind: 0,
	/** `<` of the tag, where its name starts and ends, and just past its `>`. */
	lt: 0,
	ns: 0,
	ne: 0,
	end: 0,
	open: false
};

/** From `i` (in the data state), read up to the next start or end tag into `TOKEN`; false when
 *  none comes. Comments and bogus comments are stepped over, or read as a token when `comments`.
 *  A start tag's attributes go to `sink` as they are read (before the tag is known to end: when the
 *  input ends inside it, step is false). */
function step(
	html: string,
	i: number,
	sink: AttrSink | null,
	comments = false,
	cdata = false
): boolean {
	const n = html.length;
	while (i < n) {
		const lt = html.indexOf('<', i);
		if (lt === -1) return false;
		const c = html.charCodeAt(lt + 1);
		// (a start tag first: most `<` open one)
		if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90)) {
			// (`name_end` and `tag_end` in line: the walk's one step per tag)
			let ne = lt + 2;
			let e = html.charCodeAt(ne);
			while (
				e > 62 ||
				!(e === 62 || e === 32 || e === 47 || e !== e || (e <= 13 && e >= 9 && e !== 11))
			)
				e = html.charCodeAt(++ne);
			const end = e === 62 ? ne + 1 : read_attrs(html, ne, sink);
			if (end < 0) return false;
			TOKEN.kind = 1;
			TOKEN.lt = lt;
			TOKEN.ns = lt + 1;
			TOKEN.ne = ne;
			TOKEN.end = end;
			return true;
		}
		if (c === 33 /* ! */ && html.startsWith('<!--', lt)) {
			// (`<!-->` and `<!--->` are whole comments; else the first `-->` or `--!>` ends it)
			let end: number;
			if (html.charCodeAt(lt + 4) === 62) end = lt + 5;
			else if (html.startsWith('->', lt + 4)) end = lt + 6;
			else {
				// (each `--` in the comment, in order: the first one followed by `>` or `!>` ends it)
				let k = html.indexOf('--', lt + 4);
				for (;;) {
					if (k === -1) return comments && comment_token(lt, n, true);
					const e = html.charCodeAt(k + 2);
					if (e === 62) {
						end = k + 3;
						break;
					}
					if (e === 33 && html.charCodeAt(k + 3) === 62) {
						end = k + 4;
						break;
					}
					k = html.indexOf('--', k + 1);
				}
			}
			if (comments) return comment_token(lt, end);
			i = end;
			continue;
		}
		if (cdata && c === 33 && html.startsWith('[CDATA[', lt + 2)) {
			const close = html.indexOf(']]>', lt + 9);
			if (close === -1) return false;
			i = close + 3;
			continue;
		}
		if (c === 33 /* ! */ || c === 63 /* ? */) {
			const gt = html.indexOf('>', lt + 2);
			if (gt === -1) return comments && comment_token(lt, n, true);
			if (comments) return comment_token(lt, gt + 1);
			i = gt + 1;
			continue;
		}
		if (c === 47 /* / */) {
			const d = html.charCodeAt(lt + 2);
			if (is_letter(d)) {
				const ne = name_end(html, lt + 3);
				const end = tag_end(html, ne);
				if (end === -1) return false;
				TOKEN.kind = 2;
				TOKEN.lt = lt;
				TOKEN.ns = lt + 2;
				TOKEN.ne = ne;
				TOKEN.end = end;
				return true;
			}
			if (d === 62 /* > */) {
				i = lt + 3;
				continue;
			}
			const gt = html.indexOf('>', lt + 2);
			if (gt === -1) return comments && lt + 2 < n && comment_token(lt, n, true);
			if (comments) return comment_token(lt, gt + 1);
			i = gt + 1;
			continue;
		}
		i = lt + 1;
	}
	return false;
}

function comment_token(lt: number, end: number, open = false): true {
	TOKEN.kind = 3;
	TOKEN.lt = lt;
	TOKEN.ns = TOKEN.ne = lt;
	TOKEN.end = end;
	TOKEN.open = open;
	return true;
}

/** Where the walk goes on after the start tag in `TOKEN`: past its text when it is a raw-text
 *  element (-1 when that text runs to the end), else just past the tag. */
function after_start(html: string): number {
	const raw = raw_name(html, TOKEN.ns, TOKEN.ne);
	if (raw === null) return TOKEN.end;
	return raw_close(html, TOKEN.end, raw);
}

/** Where the attribute `attr` (lower case) of `tag`, a `<name …>` start tag of `html`, has its value
 *  start (inside its quotes), or -1 when it is absent or has no value: where a rewrite of the value
 *  splices. A function, not a `FoundTag` method, so a bundle that never rewrites leaves it out. */
export function value_at(html: string, tag: FoundTag, name: string, attr: string): number {
	let at = -1;
	read_attrs(html, tag.start + 1 + name.length, (ns, ne, vs, _ve, vq) => {
		if (!name_is(html, ns, ne, attr)) return;
		// (a bare attribute has no value to splice into)
		at = vq === -1 ? -1 : vs;
		return true;
	});
	return at;
}

/** Where each copy of the attribute `attr` (lower case) of `tag`, a `<name …>` start tag of
 *  `html`, is, in order: from the whitespace before its name to just past its value (past the
 *  closing quote of a quoted one). What a rewrite cuts to drop the attribute, read the way the
 *  browser reads it: any quoting, spaces around `=`, any case, every copy. */
export function attr_spans(
	html: string,
	tag: FoundTag,
	name: string,
	attr: string
): Array<[start: number, end: number]> {
	const spans: Array<[number, number]> = [];
	read_attrs(html, tag.start + 1 + name.length, (ns, ne, _vs, ve, vq) => {
		if (!name_is(html, ns, ne, attr)) return;
		let start = ns;
		while (is_space(html.charCodeAt(start - 1))) start--;
		// (bare: the name alone; quoted: past the closing quote; unquoted: the value's end)
		let end = ne;
		if (vq !== -1) end = vq === 0 ? ve : ve + 1;
		spans.push([start, end]);
	});
	return spans;
}

/** The start tag whose name ends at `after` (its `<` at `lt`), up to its `>`. Null when the HTML
 *  ends inside it (an unclosed tag or quoted value), as a browser drops it. */
export function read_tag(html: string, lt: number, after: number): FoundTag | null {
	const end = tag_end(html, after);
	if (end === -1) return null;
	return found(html, lt, end, raw_name(html, lt + 1, after), after);
}

/** The start tag the walk read into `TOKEN`. */
function found_token(html: string): FoundTag {
	return found(html, TOKEN.lt, TOKEN.end, raw_name(html, TOKEN.ns, TOKEN.ne), TOKEN.ne);
}

function found(html: string, lt: number, end: number, raw: string | null, after: number): FoundTag {
	let next = end;
	if (raw !== null) {
		next = raw_close(html, end, raw);
		if (next === -1) next = html.length;
	}
	return new Tag(lt, end, next, html, after);
}

/** The first `<name …>` start tag in `html` from `from` (a point the browser reads as markup: 0,
 *  or a tag's `next`), read the way a browser reads one, or null (none, or the HTML ends inside a
 *  comment, a tag or a raw-text element's text). `next_tag(html, name, t.next)` is the one after
 *  `t`: the loop form of `tags()` for hot paths. */
export function next_tag(html: string, name: string, from: number): FoundTag | null {
	let i = from;
	while (step(html, i, null)) {
		if (TOKEN.kind === 2) {
			i = TOKEN.end;
			continue;
		}
		if (name_is(html, TOKEN.ns, TOKEN.ne, name)) return found_token(html);
		i = after_start(html);
		if (i === -1) return null;
	}
	return null;
}

/** The first start or end tag named `name` in `html` from `from`, read as `next_tag` reads them:
 *  `{ tag }` for a start tag (go on from `tag.next`), `{ close, end }` for an end tag (its `<` and
 *  just past its `>`; go on from `end`), or null. For a scan that balances an element's own tags
 *  (postrender's stitch holes). */
export function next_open_or_close(
	html: string,
	name: string,
	from: number
): { readonly tag: FoundTag } | { readonly close: number; readonly end: number } | null {
	let i = from;
	while (step(html, i, null)) {
		if (TOKEN.kind === 2) {
			if (name_is(html, TOKEN.ns, TOKEN.ne, name)) return { close: TOKEN.lt, end: TOKEN.end };
			i = TOKEN.end;
			continue;
		}
		if (name_is(html, TOKEN.ns, TOKEN.ne, name)) return { tag: found_token(html) };
		i = after_start(html);
		if (i === -1) return null;
	}
	return null;
}

/** Each `<name …>` start tag in `html` from `from`, in order, read the way a browser reads one.
 *  `name` is a tag name (lower case: letters, digits, `-`). */
export function* tags(html: string, name: string, from = 0): Generator<FoundTag> {
	for (let t = next_tag(html, name, from); t !== null; t = next_tag(html, name, t.next)) yield t;
}

/** The first start tag of any name in `html` from `from` (as `next_tag` reads one), or null: for a
 *  rewrite that reads every tag (federation's asset pinning). Its name, when wanted, is
 *  `tag_name(html, tag)`: a walk over every tag makes no string per tag. `visit` is handed each of
 *  its attributes, in source order, while the walk reads the tag (once, not read again): its name
 *  `html[ns, ne)` as written (any case, repeats included) and its value `html[vs, ve)` (`vq` the
 *  quote's char code, 0 when unquoted, -1 when bare). Null: no tag, or the HTML ended inside one
 *  (whose attributes may have been visited). */
export function next_any_tag(
	html: string,
	from: number,
	visit: ((ns: number, ne: number, vs: number, ve: number, vq: number) => void) | null = null
): FoundTag | null {
	let i = from;
	while (step(html, i, visit)) {
		if (TOKEN.kind === 2) {
			i = TOKEN.end;
			continue;
		}
		return found_token(html);
	}
	return null;
}

/** The name of `tag`, a start tag of `html`, as the browser keeps it (ASCII in lower case). */
export function tag_name(html: string, tag: FoundTag): string {
	return name_of(html, tag.start + 1, name_end(html, tag.start + 1));
}

/** Where a marker's text sits in `html`, read forward with the tags of one walk: a tag whose span
 *  does not hold it cannot carry the marker, so `holds()` lets a scan read attributes only where it
 *  can be. The needle is what every match spells: a string when the caller compares a value exactly,
 *  a global case-blind pattern when it reads an attribute name (names come in any case). */
export class Needle {
	readonly #html: string;
	readonly #needle: string | RegExp;
	#at = -1;
	/** True once the text appears nowhere from the last tag asked about on: no later tag holds it.
	 *  (A field, not a getter: scans read it once per tag.) */
	gone = true;
	constructor(html: string, needle: string | RegExp, from = 0) {
		this.#html = html;
		this.#needle = needle;
		this.#find(from);
	}

	#find(from: number): void {
		const needle = this.#needle;
		let at: number;
		if (typeof needle === 'string') at = this.#html.indexOf(needle, from);
		else {
			needle.lastIndex = from;
			at = needle.exec(this.#html)?.index ?? -1;
		}
		this.#at = at;
		this.gone = at === -1;
	}

	/** Whether `tag`'s span holds the text. Ask in document order (the tags of one walk). */
	holds(tag: FoundTag): boolean {
		if (this.#at < tag.start) {
			if (this.gone) return false;
			this.#find(tag.start);
			if (this.gone) return false;
		}
		return this.#at < tag.end;
	}
}

/** The text of the element `tag` (named `name`) opens, as written: a raw-text element's (a
 *  `<script>`, a `<style>`) up to the end tag the browser closes it with, any other's (a
 *  `<template>`, the `<head>`) up to its first `</name` outside comments and raw text. Null when it
 *  never closes. */
export function text_of(html: string, tag: FoundTag, name: string): string | null {
	const raw = raw_name(html, tag.start + 1, tag.start + 1 + name.length);
	if (raw !== null) {
		const close = raw_close(html, tag.end, raw);
		return close === -1 ? null : html.slice(tag.end, close);
	}
	// (not raw text: up to its first `</name` the walk reads, past comments and raw text inside)
	for (let i = tag.end; step(html, i, null);) {
		if (TOKEN.kind === 2 && name_is(html, TOKEN.ns, TOKEN.ne, name))
			return html.slice(tag.end, TOKEN.lt);
		i = TOKEN.kind === 2 ? TOKEN.end : after_start(html);
		if (i === -1) return null;
	}
	return null;
}

/** `</name` in any case, followed by what ends a tag name, starting at `at`? */
function end_tag_at(html: string, at: number, name: string): boolean {
	if (html.charCodeAt(at) !== 60 /* < */ || html.charCodeAt(at + 1) !== 47 /* / */) return false;
	const after = at + 2 + name.length;
	if (!name_is(html, at + 2, after, name)) return false;
	const c = html.charCodeAt(after);
	return is_space(c) || c === 47 /* / */ || c === 62; /* > */
}

/** The next `</name` (any case) at or after `from`, or -1: a cheap search for candidates. */
function next_end_candidate(html: string, from: number, name: string): number {
	for (let at = html.indexOf('</', from); at !== -1; at = html.indexOf('</', at + 2))
		if (end_tag_at(html, at, name)) return at;
	return -1;
}

/** Where a document's head ends: the `<` of its `</head` end tag as the walk reads it (any case;
 *  never a `</head>` in a head script's text, a comment or an attribute value), or -1 when it has
 *  none. The walk stops there: it never reads the body, and a chunk with no `</head` at all is not
 *  walked (test/document-assembly.test.ts). */
export function head_end(html: string): number {
	return walk_head(html, null, false, 0, false);
}

/** Start tags a head walk kept, in order: each as `next_tag` reads it, and its name. */
export interface HeadTagList {
	readonly tags: FoundTag[];
	/** Each tag's name, in lower case. */
	readonly names: HeadTagName[];
}

/** A document's head as one walk reads it: where it ends (`head_end`'s answer) and, when it has an
 *  end, its `head`, `script`, `link` and `meta` start tags in order. The page transform asks every
 *  question of the head through these (server/head-presence.ts `HeadTags`), so the head is walked
 *  once per response. */
export interface HeadRead extends HeadTagList {
	readonly end: number;
}

/** The start tags a `HeadTagList` keeps. */
export type HeadTagName = 'head' | 'link' | 'meta' | 'script';

/** `html`'s head, read once (see `HeadRead`); no tags when it has no end. */
export function read_head(html: string): HeadRead {
	const list: HeadTagList = { tags: [], names: [] };
	const end = walk_head(html, list, false, 0, false);
	return end === -1 ? { end, tags: [], names: [] } : { end, tags: list.tags, names: list.names };
}

/** The next `head`, `link`, `meta` or `script` start tag of `html` from `from` (a point the walk
 *  reads as markup: 0, or what the last call returned), pushed onto `list`. Returns where to go on
 *  from, or -1 when none comes (or the walk stops where `next_tag` stops: the HTML ends inside a
 *  comment, a tag or a raw text). */
export function read_head_tag(html: string, from: number, list: HeadTagList): number {
	return walk_head(html, list, true, from, true);
}

function head_tag_name(html: string, ns: number, ne: number): HeadTagName | null {
	const n = ne - ns;
	if (n === 4) {
		if (name_is(html, ns, ne, 'link')) return 'link';
		if (name_is(html, ns, ne, 'meta')) return 'meta';
		if (name_is(html, ns, ne, 'head')) return 'head';
		return null;
	}
	return n === 6 && name_is(html, ns, ne, 'script') ? 'script' : null;
}

function walk_head(
	html: string,
	keep: HeadTagList | null,
	whole: boolean,
	from: number,
	one: boolean
): number {
	let candidate = whole ? html.length : next_end_candidate(html, 0, 'head');
	let templates = 0;
	let walked = false;
	for (let i = from; candidate !== -1 && step(html, i, null);) {
		if (walked && TOKEN.lt >= candidate) return candidate;
		if (!whole && TOKEN.lt > candidate) {
			// (the candidate was inside a script, a comment or a value: the next one, if any)
			candidate = next_end_candidate(html, TOKEN.lt, 'head');
			if (candidate === -1) return -1;
		}
		if (TOKEN.kind === 2) {
			if (!whole && TOKEN.lt === candidate) {
				// @why a template's parts ignore a </head>: the head ends at one outside every template (test: test/document-assembly.test.ts › a </head> in a head <template> is not the end of the head, nor one in a template in a template (#2647))
				if (templates === 0) return candidate;
				candidate = next_end_candidate(html, TOKEN.end, 'head');
			} else if (
				templates !== 0 &&
				TOKEN.ne - TOKEN.ns === 8 &&
				name_is(html, TOKEN.ns, TOKEN.ne, 'template')
			)
				templates--;
			i = TOKEN.end;
			continue;
		}
		if (TOKEN.ne - TOKEN.ns === 8 && name_is(html, TOKEN.ns, TOKEN.ne, 'template')) templates++;
		else if (
			templates !== 0 &&
			!whole &&
			!walked &&
			TEMPLATE_PART_RE.test(name_of(html, TOKEN.ns, TOKEN.ne))
		) {
			// @why a count of template tags is the browser's only while a template holds no svg, math, select or columns, which the browser reads apart: from one of those on, the full walk says where the head ends (test: test/template-depth-differential.test.ts › head_end takes the </head> the browser ends the head with, on heads of templates and of the places a </head> is text (#2647))
			candidate = walked_head_end(html);
			walked = true;
			if (candidate === -1 || TOKEN.lt >= candidate) return candidate;
		}
		const name = keep === null ? null : head_tag_name(html, TOKEN.ns, TOKEN.ne);
		if (name !== null) {
			const t = found_token(html);
			keep!.tags.push(t);
			keep!.names.push(name);
			i = t.next;
			if (one) return i;
			continue;
		}
		i = after_start(html);
		if (i === -1) return -1;
	}
	return -1;
}

const TEMPLATE_PART_RE = /^(?:svg|math|select|col|colgroup|frameset)$/;

function walked_head_end(html: string): number {
	const open = new OpenElements();
	for (const at = new MarkupCursor(html, open); at.next();)
		if (at.kind === 2 && at.name === 'head' && open.templates === 0) return at.start;
	return -1;
}

/** Where a document's body ends: the `<` of its LAST `</body` (any case) outside every
 *  `<template>`, found from the back. `depth`: the templates earlier chunks of the response left
 *  open ({@link read_body}). Walked only when a template may still be open in front of it (the
 *  browser ignores a `</body>` there, while one in a table or a select still ends the body for a
 *  script put before it): a page's body is megabytes, and its end is its last bytes. So a `</body>`
 *  in a script or comment AFTER the real end tag would be taken for it, which Kit never writes
 *  (test/document-assembly.test.ts names that case). */
export function body_end(html: string, depth: number = 0): number {
	const at = last_body_end(html);
	return at === -1 ? -1 : read_from(html, depth, at, false).end;
}

/** How many `<template>`s are open where `html` ends, when `depth` were open where it starts
 *  ({@link read_body}). */
export function templates_open(html: string, depth: number): number {
	return read_body(html, depth).open;
}

/** A chunk's body end ({@link body_end}) and the templates it leaves open, from one read: `depth`
 *  were open where it starts, and `open` goes on to the next chunk of the response. Read as the
 *  browser reads the markup (a `<template` in script text, a comment, an attribute or svg opens
 *  nothing, and a stray `</template>` closes nothing) whenever a quick count says a template may be
 *  open; a chunk that spells no `<template` costs one quick check. With `carry` false (a response's
 *  last chunk, whose `open` nobody reads) a template after the body end is not walked. */
export function read_body(
	html: string,
	depth: number,
	carry: boolean = true
): { end: number; open: number } {
	return read_from(html, depth, last_body_end(html), carry);
}

function read_from(
	html: string,
	depth: number,
	at: number,
	carry: boolean
): { end: number; open: number } {
	if (depth === 0) {
		ANY_TEMPLATE_RE.lastIndex = 0;
		if (!ANY_TEMPLATE_RE.test(html)) return { end: at, open: 0 };
		const first_template = ANY_TEMPLATE_RE.lastIndex - '<template'.length;
		if (!carry && (at === -1 || first_template > at)) return { end: at, open: 0 };
	}
	return scan_templates(html, depth, carry ? html.length : at) ?? walk_templates(html, depth);
}

function last_body_end(html: string): number {
	// (the usual spelling from the back first; any case from there on, or from the start when it is
	// not there: a chunk with no body end, or one written in another case)
	let at = html.lastIndexOf('</body');
	if (at !== -1 && !end_tag_at(html, at, 'body')) at = -1;
	BODY_END_RE.lastIndex = at === -1 ? 0 : at;
	for (let m = BODY_END_RE.exec(html); m !== null; m = BODY_END_RE.exec(html)) at = m.index;
	return at;
}

// static: one search for `body_end`, reset before each use
const BODY_END_RE = /<\/body[\t\n\f\r />]/gi;
const ANY_TEMPLATE_RE = /<template/gi;

// @why a template count reads with care the tags that open a template, end a body, start raw text or svg and math, or change how a template reads its parts (test: test/template-depth-differential.test.ts › templates_open and body_end count the templates the browser has open where a body ends, on pages of templates and of the places their tags are text)
const CAREFUL_HTML =
	'template|body|script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext|svg|math|select|frameset|colgroup|col';
// @why in svg or math the integration points and the tags that break out bring HTML back (test: test/template-depth-differential.test.ts › templates_open and body_end count the templates the browser has open where a body ends, on pages of templates and of the places their tags are text)
const CAREFUL_FOREIGN = `${CAREFUL_HTML}|foreignobject|desc|annotation-xml|mi|mo|mn|ms|mtext|font|b|big|blockquote|br|center|code|dd|div|dl|dt|em|embed|h[1-6]|head|hr|i|img|li|listing|menu|meta|nobr|ol|p|pre|ruby|s|small|span|strong|strike|sub|sup|table|tt|u|ul|var`;
// @why each run of a name, of spaces or of an unquoted value ends where the next character cannot go on with it, so a tag that is not plain fails in one try, not in every way of cutting the run (test: test/template-depth-differential.test.ts › a tag whose name, attribute name, spaces or unquoted value run on and end in a `<` is read in one try, not in every way of cutting the run)
const PLAIN_ATTRS = `(?:[\\t\\n\\f\\r /]+(?![\\t\\n\\f\\r /])|[^\\t\\n\\f\\r />"'<=]+(?![^\\t\\n\\f\\r />"'<=])(?:[\\t\\n\\f\\r ]*=[\\t\\n\\f\\r ]*(?:"[^"<>]*"|'[^'<>]*'|[^\\t\\n\\f\\r "'<>=\`]+(?![^\\t\\n\\f\\r "'<>=\`])))?)*>`;
const skip_re = (careful: string): RegExp =>
	new RegExp(
		`(?:[^<]+|<\\/?(?!(?:${careful})(?:[\\t\\n\\f\\r />]|$))[A-Za-z][^\\t\\n\\f\\r />"'<=]*(?![^\\t\\n\\f\\r />"'<=])${PLAIN_ATTRS}|<!--(?!-?>)[^<]*?--!?>|<(?![A-Za-z!?/])){0,4096}`,
		'iy'
	);
const careful_re = (careful: string, foreign: string): RegExp =>
	new RegExp(
		`<(?:!--|${foreign}!|\\?|\\/(?![A-Za-z])|(\\/?)(${careful})(?=[\\t\\n\\f\\r />]|$))`,
		'iy'
	);
const SKIP_HTML = skip_re(CAREFUL_HTML);
const SKIP_FOREIGN = skip_re(CAREFUL_FOREIGN);
const CAREFUL_AT_HTML = careful_re(CAREFUL_HTML, '');
const CAREFUL_AT_FOREIGN = careful_re(CAREFUL_FOREIGN, '!\\[CDATA\\[|');

// @why a template count from one search for the markup that can hide a `<template` or `</template` from the browser, read as the browser's tokenizer reads it, so a `</template` in a comment, script, attribute or raw text closes nothing; where svg, math, a select or a template of columns could make the tree builder read it apart, the full walk reads it (test: test/template-depth-differential.test.ts › templates_open and body_end count the templates the browser has open where a body ends, on pages of templates and of the places their tags are text)
function scan_templates(
	html: string,
	depth: number,
	stop: number
): { end: number; open: number } | null {
	let open = depth;
	let end = -1;
	let svg = 0;
	let math = 0;
	let select = false;
	let pos = 0;
	for (;;) {
		const foreign = svg + math !== 0;
		const skip = foreign ? SKIP_FOREIGN : SKIP_HTML;
		skip.lastIndex = pos;
		skip.test(html);
		const i = skip.lastIndex;
		if (i >= html.length || i > stop) break;
		// @why a skip reads at most 4096 pieces, so the search's backtracking room never grows with the page (test: test/template-depth-differential.test.ts › a page of millions of plain tags has its templates counted, the search never running out of room)
		if (html.charCodeAt(i) !== 60) {
			pos = i;
			continue;
		}
		const re = foreign ? CAREFUL_AT_FOREIGN : CAREFUL_AT_HTML;
		re.lastIndex = i;
		const m = re.exec(html);
		if (m === null) {
			// @why a tag of another name with a `<`, quote or `=` where the skip reads with care ends where the tokenizer ends it (test: test/template-depth-differential.test.ts › templates_open and body_end count the templates the browser has open where a body ends, on pages of templates and of the places their tags are text)
			const next = tag_end(html, name_end(html, html.charCodeAt(i + 1) === 47 ? i + 2 : i + 1));
			if (next === -1) break;
			pos = next;
			continue;
		}
		const name = m[2];
		if (name === undefined) {
			const next = bogus_end(html, i, svg + math !== 0);
			if (next === FOREIGN_CDATA) return null;
			if (next === -1) break;
			pos = next;
			continue;
		}
		const close = m[1] !== '';
		const lower = name.toLowerCase();
		const next = tag_end(html, i + (close ? 2 : 1) + name.length);
		if (next === -1) break;
		pos = next;
		if (close) {
			if (lower === 'template') {
				if (foreign) return null;
				if (open !== 0) open--;
			} else if (lower === 'body') {
				if (open === 0) end = i;
			} else if (lower === 'svg') {
				if (svg !== 0) svg--;
			} else if (lower === 'math') {
				if (math !== 0) math--;
			}
			continue;
		}
		if (lower === 'template') {
			if (foreign) return null;
			open++;
		} else if (lower === 'svg' || lower === 'math') {
			if (select) return null;
			if (lower === 'svg') svg++;
			else math++;
		} else if (lower === 'select') select = true;
		else if (lower === 'frameset') return null;
		else if (lower === 'col' || lower === 'colgroup') {
			if (open !== 0) return null;
		} else if (lower !== 'body') {
			const raw = foreign ? null : raw_name(html, i + 1, i + 1 + name.length);
			if (raw === null) {
				// @why in svg or math an element whose text holds no tag reads alike as raw text or not (test: test/template-depth-differential.test.ts › templates_open and body_end count the templates the browser has open where a body ends, on pages of templates and of the places their tags are text)
				const at = foreign ? plain_close(html, next, lower) : -1;
				if (at === -1) return null;
				pos = at;
			} else {
				if (select && raw !== 'script' && raw !== 'textarea') return null;
				const at = raw_close(html, next, raw);
				if (at === -1) break;
				pos = at;
			}
		}
	}
	return { end, open };
}

function bogus_end(html: string, lt: number, foreign: boolean): number {
	if (html.startsWith('<!--', lt)) {
		if (html.charCodeAt(lt + 4) === 62) return lt + 5;
		if (html.startsWith('->', lt + 4)) return lt + 6;
		for (let k = html.indexOf('--', lt + 4); k !== -1; k = html.indexOf('--', k + 1)) {
			const e = html.charCodeAt(k + 2);
			if (e === 62) return k + 3;
			if (e === 33 && html.charCodeAt(k + 3) === 62) return k + 4;
		}
		return -1;
	}
	if (foreign && html.startsWith('[CDATA[', lt + 2)) return FOREIGN_CDATA;
	if (html.charCodeAt(lt + 1) === 47 && html.charCodeAt(lt + 2) === 62) return lt + 3;
	const gt = html.indexOf('>', lt + 2);
	return gt === -1 ? -1 : gt + 1;
}

const FOREIGN_CDATA = -2;

function plain_close(html: string, from: number, name: string): number {
	const lt = html.indexOf('<', from);
	return lt !== -1 && closes(html, lt, name) ? lt : -1;
}

function walk_templates(html: string, depth: number): { end: number; open: number } {
	let end = -1;
	const context = ['html', 'body'];
	for (let d = 0; d < depth; d++) context.push('template');
	const open = new OpenElements(context);
	for (const at = new MarkupCursor(html, open); at.next();)
		if (at.kind === 2 && at.name === 'body' && open.templates === 0) end = at.start;
	return { end, open: open.templates };
}

/** What a piece of `markup_tokens` is: text (a raw-text element's whole text too), a start tag, an
 *  end tag, or a comment (a bogus comment and a doctype too). */
export type MarkupKind = 0 | 1 | 2 | 3;

/** `html` cut into the pieces the browser's tokenizer reads, in order and covering it whole: each
 *  `[start, end)` handed to `visit` with its kind. For a reader that splits markup at its tags (a
 *  diff), where a `<` inside a value, a comment or a script is not a tag. A comment the HTML ends
 *  inside runs to the end, as the browser reads it; past where it ends inside a tag, the rest is
 *  one text piece. `ne`: where a tag's name ends (its name is
 *  `html[start + 1, ne)` for a start tag, `html[start + 2, ne)` for an end tag; `start` otherwise). */
export function markup_tokens(
	html: string,
	visit: (kind: MarkupKind, start: number, end: number, ne: number) => void
): void {
	const at = new MarkupCursor(html);
	while (at.next()) visit(at.kind, at.start, at.end, at.ne);
}

const SPACES: readonly Space[] = [false, false, 'svg', 'math', false];

function space_code(s: Space): number {
	if (s === false) return 0;
	return s === 'svg' ? 2 : 3;
}

const TABLE_PARTS: ReadonlySet<string> = new Set([
	'caption',
	'col',
	'colgroup',
	'tbody',
	'thead',
	'tfoot',
	'tr',
	'td',
	'th'
]);

/** What the start tag `name` (lower case), whose name ends at `ne`, carries that changes how it is
 *  read, as `OpenElements.start`'s `attrs` bits: {@link ATTRS_HTML} for a `font`'s `color`, `face`
 *  or `size` or an `annotation-xml`'s `encoding` of `text/html` or `application/xhtml+xml`;
 *  {@link ATTRS_MARK} for an `og-` attribute on a `body` or `html`, an `og-h` on a formatting element or a table part;
 *  {@link ATTRS_HIDDEN} for an `<input type=hidden>`. */
export function html_attrs(html: string, name: string, ne: number): number {
	if (name === 'body' || name === 'html') {
		let bits = 0;
		read_attrs(html, ne, (ns, e) => {
			if (e - ns > 3 && name_is(html, ns, ns + 3, 'og-')) bits = ATTRS_MARK;
			return bits !== 0;
		});
		return bits;
	}
	if (name === 'annotation-xml') {
		let bits = 0;
		read_attrs(html, ne, (ns, e, vs, ve) => {
			if (!name_is(html, ns, e, 'encoding')) return false;
			if (name_is(html, vs, ve, 'text/html') || name_is(html, vs, ve, 'application/xhtml+xml'))
				bits = ATTRS_HTML;
			return true;
		});
		return bits;
	}
	if (name === 'input') {
		let bits = 0;
		read_attrs(html, ne, (ns, e, vs, ve) => {
			if (!name_is(html, ns, e, 'type')) return false;
			if (name_is(html, vs, ve, 'hidden')) bits = ATTRS_HIDDEN;
			return true;
		});
		return bits;
	}
	if (TABLE_PARTS.has(name)) {
		let bits = 0;
		read_attrs(html, ne, (ns, e) => {
			if (name_is(html, ns, e, 'og-h')) bits = ATTRS_MARK;
			return bits !== 0;
		});
		return bits;
	}
	if (!is_formatting(name)) return 0;
	let bits = 0;
	read_attrs(html, ne, (ns, e) => {
		if (name_is(html, ns, e, 'og-h')) bits |= ATTRS_MARK;
		else if (
			name === 'font' &&
			(name_is(html, ns, e, 'color') ||
				name_is(html, ns, e, 'face') ||
				name_is(html, ns, e, 'size'))
		)
			bits |= ATTRS_HTML;
		return false;
	});
	return bits;
}

/**
 * `markup_tokens` pulled one piece at a time, for a reader that keeps its own state between pieces
 * (reshape's lexer): ONE cursor whose fields each `next()` rewrites (a document is tens of thousands
 * of pieces; an object per piece is garbage paid on every request). Read the fields before the next
 * `next()`. `raw`: a text piece that is a raw-text element's text (a script's, a style's…).
 */
/** A reader that opens some start tags as a stand-in (`<og-as>`) rather than as written: asked for
 *  each start tag before the model takes it. */
export interface StandIns {
	/** Should the start tag `name` (its name ending at `ne`, the tag spanning `start` to `end`, with
	 *  `attrs` as {@link html_attrs} reads them) open as a stand-in, given the elements `open`? */
	stands_in(
		html: string,
		name: string,
		ne: number,
		start: number,
		end: number,
		attrs: number,
		open: OpenElements
	): boolean;
}

export class MarkupCursor {
	kind: MarkupKind = 0;
	start = 0;
	end = 0;
	ne = 0;
	raw = false;
	/** A tag's name, in lower case (`''` for text and comments). */
	name = '';
	/** The open elements, as of the piece handed out last (a tag's `cut` and `pushed` too). */
	readonly open: OpenElements;
	readonly #html: string;
	#i = 0;
	/** the pieces one step read, not yet handed out: kind, start, end, ne, and for text what
	 *  `text_code` says (1: raw text), for a tag its space as 2 (svg) or 3 (math), for a comment 1:
	 *  the input ends inside it (up to three) */
	readonly #queue: number[] = [];
	#at = 0;
	/** the handed-out piece's last queue slot */
	#v = 0;
	#tag = '';
	#cdata: boolean;
	readonly #stand_ins: StandIns | null;
	readonly #more: boolean;
	/** `open`: the elements open where `html` starts (a chunk's, read on from the last one), updated
	 *  as the walk goes. `stand_ins`: opens the start tags it picks as `<og-as>`. `more`: `html` is
	 *  one chunk of a stream that goes on, so a tag its end cuts (`<`, `<d`, `</p`, `<div class="a`)
	 *  is not text to `open`: the next chunk reads it again, whole. */
	constructor(
		html: string,
		open: OpenElements | null = null,
		stand_ins: StandIns | null = null,
		more = false
	) {
		this.#html = html;
		this.open = open ?? new OpenElements();
		this.#cdata = this.open.cdata;
		this.#stand_ins = stand_ins;
		this.#more = more;
	}

	/** A tag's space: for a start tag, the one it opens in; for an end tag, the one it is read in;
	 *  for text, the one it sits in (`false`: HTML). */
	get space(): Space {
		return SPACES[this.#v];
	}

	/** The comment piece runs to the end of the input, never closed there: in a stream, the next
	 *  chunk may still close it. */
	get unclosed(): boolean {
		return this.kind === 3 && this.#v === 1;
	}

	/** The text piece is an svg or math `style`'s or `script`'s: markup to the browser, never words. */
	get foreign_raw(): boolean {
		return this.kind === 0 && this.#v === 4;
	}

	/** From this piece on, a browser may read the markup apart from the walk (`open.contested`
	 *  says why): what is read here is not to be trusted. */
	get contested(): boolean {
		return this.open.contested !== '';
	}

	next(): boolean {
		const q = this.#queue;
		if (this.#at === q.length) {
			q.length = 0;
			this.#at = 0;
			const html = this.#html;
			const n = html.length;
			const i = this.#i;
			if (i >= n) return false;
			const open = this.open;
			if (!step(html, i, null, true, this.#cdata)) {
				const cut = this.#more ? tag_cut(html, i, n) : -1;
				if (cut !== i) open.text(html, i, cut === -1 ? n : cut);
				q.push(0, i, n, i, open.text_code());
				this.#i = n;
			} else {
				const kind = TOKEN.kind;
				const lt = TOKEN.lt;
				const end = TOKEN.end;
				const ns = TOKEN.ns;
				const ne = TOKEN.ne;
				if (lt > i) {
					open.text(html, i, lt);
					q.push(0, i, lt, i, open.text_code());
				}
				let code = 0;
				let next = end;
				if (kind === 1) {
					const name = name_of(html, ns, ne);
					const raw = raw_name(html, ns, ne);
					const self = html.charCodeAt(end - 2) === 47;
					const attrs = html_attrs(html, name, ne);
					code = space_code(
						this.#stand_ins !== null &&
							this.#stand_ins.stands_in(html, name, ne, lt, end, attrs, open)
							? open.start('og-as', self, false, 0, name)
							: open.start(name, self, raw !== null, attrs)
					);
					if (raw !== null && code === 0) next = raw_close(html, end, raw);
					this.#tag = name;
				} else if (kind === 2) {
					const name = name_of(html, ns, ne);
					code = space_code(open.end(name));
					this.#tag = name;
				} else {
					if (TOKEN.open) code = 1;
					if (open.at_point && html.startsWith('<![CDATA[', lt)) contested_cdata(html, lt, open);
					else if (kind === 3) open.comment();
				}
				this.#cdata = open.cdata;
				if (next === -1) next = n;
				q.push(kind, lt, end, ne, code);
				if (next > end) q.push(0, end, next, end, 1);
				this.#i = next;
			}
		}
		const k = this.#at;
		const kind = (this.kind = q[k] as MarkupKind);
		this.start = q[k + 1];
		this.end = q[k + 2];
		this.ne = q[k + 3];
		this.#v = q[k + 4];
		this.raw = kind === 0 && this.#v === 1;
		this.name = kind === 1 || kind === 2 ? this.#tag : '';
		this.#at = k + 5;
		return true;
	}
}

/** Where a tag the end of `html` cuts starts in the text `[from, to)` (`to` its end): a `<` before
 *  a letter, `!` or `/`, or a `<` that is its last character. -1 when none. */
export function tag_cut(html: string, from: number, to: number): number {
	for (let lt = html.indexOf('<', from); lt !== -1 && lt < to; lt = html.indexOf('<', lt + 1)) {
		if (lt + 1 === to) return lt;
		const c = html.charCodeAt(lt + 1) | 32;
		if ((c >= 97 && c <= 122) || c === 33 || c === 47) return lt;
	}
	return -1;
}

/** The text of `html` as written, cut where the browser cuts it: each tag and comment, and each
 *  raw-text element's text (a script's, a style's), becomes one space. Character references are
 *  left as written. For a reader that wants words, not markup (a search index, an error page's
 *  first line). */
export function markup_text(html: string): string {
	const out: string[] = [];
	const at = new MarkupCursor(html);
	while (at.next()) {
		if (at.kind !== 0 || at.raw || at.foreign_raw) out.push(' ');
		else if (at.space === false) out.push(html.slice(at.start, at.end));
		else out.push(cdata_words(html.slice(at.start, at.end)));
	}
	return out.join('');
}

// @why at an svg or math integration point Chromium reads `<![CDATA[` as a comment to the first `>`, Firefox and WebKit as a CDATA section to `]]>` (test: test/browser/markup-engines.test.ts › a CDATA at an integration point with a < before its end is read apart by the engines, and the walk says it is contested)
function contested_cdata(html: string, lt: number, open: OpenElements): void {
	const next = html.indexOf('<', lt + 9);
	if (next !== -1 && !html.slice(lt + 9, next).includes(']]>'))
		open.contest('a CDATA section with a < in it where svg or math holds HTML');
}

function cdata_words(text: string): string {
	if (text.indexOf('<![') === -1) return text;
	return text.replaceAll('<![CDATA[', ' ').replaceAll(']]>', ' ');
}

/** Hand each attribute of the tag whose name ends at `from` to `visit`, in source order, as the
 *  browser reads them (`markup_tokens`' `ne`): its name `html[ns, ne)` as written (any case,
 *  repeats included) and its value `html[vs, ve)`, `vq` the quote's char code (0 unquoted, -1 bare).
 *  Where the tag ends (past its `>`), or -1 when the HTML ends inside it. */
export function visit_attrs(
	html: string,
	from: number,
	visit: (ns: number, ne: number, vs: number, ve: number, vq: number) => void
): number {
	return read_attrs(html, from, visit);
}

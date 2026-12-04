/**
 * THE OPEN ELEMENTS: the parser's stack of open elements, as a walk of HTML text keeps it. One model
 * for every reader of the tag walk (./markup-walk.ts): the closes a start tag implies (`<p>` before
 * a `<div>`), the HTML tags that break out of svg and math, the integration points where HTML rules
 * come back, and the end tags the browser matches, ignores, or lets close what sits above them. Each
 * tag costs the same whatever the depth: a name's open elements, and the special, scope and HTML
 * ones, are kept as index lists, so no tag walks the stack.
 */

/** Which rules a tag is read by: `false` for HTML, else the foreign space it sits in (svg or math),
 *  where `/>` closes a tag, CDATA is text, and a `style`, `title` or `script` holds markup. */
export type Space = false | 'svg' | 'math';

const N_VOID = 1;
const N_SPECIAL = 2;
const N_SCOPE = 4;
const N_BREAKS_OUT = 8;
const N_CLOSES_P = 16;
const N_HEADING = 32;
const N_FORMATTING = 64;
const N_END_IN_SCOPE = 128;
const N_LIST = 256;

const E_HTML = 1;
const E_SPECIAL = 2;
const E_SCOPE = 4;
const E_BUTTON = 8;
const E_LIST = 16;
const E_HTML_POINT = 32;
const E_TEXT_POINT = 64;
const E_HEADING = 128;
const E_CAMEL = 256;

const IGNORED = -2;

function table(groups: readonly (readonly [number, readonly string[]])[]): Map<string, number> {
	const t = new Map<string, number>();
	for (const [flag, names] of groups) for (const n of names) t.set(n, (t.get(n) ?? 0) | flag);
	return t;
}

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

/** What each HTML element's name is to the parser. */
const NAMES: ReadonlyMap<string, number> = table([
	[
		N_VOID,
		[
			'area',
			'base',
			'basefont',
			'bgsound',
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
		]
	],
	[
		N_SPECIAL,
		[
			'address',
			'applet',
			'area',
			'article',
			'aside',
			'base',
			'basefont',
			'bgsound',
			'blockquote',
			'body',
			'br',
			'button',
			'caption',
			'center',
			'col',
			'colgroup',
			'dd',
			'details',
			'dir',
			'div',
			'dl',
			'dt',
			'embed',
			'fieldset',
			'figcaption',
			'figure',
			'footer',
			'form',
			'frame',
			'frameset',
			...HEADINGS,
			'head',
			'header',
			'hgroup',
			'hr',
			'html',
			'iframe',
			'img',
			'input',
			'keygen',
			'li',
			'link',
			'listing',
			'main',
			'marquee',
			'menu',
			'meta',
			'nav',
			'noembed',
			'noframes',
			'noscript',
			'object',
			'ol',
			'p',
			'param',
			'plaintext',
			'pre',
			'script',
			'search',
			'section',
			'select',
			'source',
			'style',
			'summary',
			'table',
			'tbody',
			'td',
			'template',
			'textarea',
			'tfoot',
			'th',
			'thead',
			'title',
			'tr',
			'track',
			'ul',
			'wbr',
			'xmp'
		]
	],
	[N_SCOPE, ['applet', 'caption', 'html', 'table', 'td', 'th', 'marquee', 'object', 'template']],
	[
		N_BREAKS_OUT,
		[
			'b',
			'big',
			'blockquote',
			'body',
			'br',
			'center',
			'code',
			'dd',
			'div',
			'dl',
			'dt',
			'em',
			'embed',
			...HEADINGS,
			'head',
			'hr',
			'i',
			'img',
			'li',
			'listing',
			'menu',
			'meta',
			'nobr',
			'ol',
			'p',
			'pre',
			'ruby',
			's',
			'small',
			'span',
			'strong',
			'strike',
			'sub',
			'sup',
			'table',
			'tt',
			'u',
			'ul',
			'var'
		]
	],
	[
		N_CLOSES_P,
		[
			'address',
			'article',
			'aside',
			'blockquote',
			'center',
			'details',
			'dialog',
			'dir',
			'div',
			'dl',
			'fieldset',
			'figcaption',
			'figure',
			'footer',
			'form',
			'header',
			'hgroup',
			'main',
			'menu',
			'nav',
			'ol',
			'p',
			'search',
			'section',
			'summary',
			'ul',
			...HEADINGS,
			'pre',
			'listing',
			'table',
			'hr',
			'xmp',
			'li',
			'dd',
			'dt',
			'plaintext'
		]
	],
	[N_HEADING, HEADINGS],
	[
		N_FORMATTING,
		[
			'a',
			'b',
			'big',
			'code',
			'em',
			'font',
			'i',
			'nobr',
			's',
			'small',
			'strike',
			'strong',
			'tt',
			'u'
		]
	],
	[
		N_END_IN_SCOPE,
		[
			'address',
			'article',
			'aside',
			'blockquote',
			'button',
			'center',
			'details',
			'dialog',
			'dir',
			'div',
			'dl',
			'fieldset',
			'figcaption',
			'figure',
			'footer',
			'form',
			'header',
			'hgroup',
			'listing',
			'main',
			'menu',
			'nav',
			'ol',
			'pre',
			'search',
			'section',
			'summary',
			'ul',
			'applet',
			'marquee',
			'object'
		]
	],
	[N_LIST, ['ol', 'ul']]
]);

/** Every start tag the parser may close an open element for (a `<p>` before a `<div>`, an `<li>`
 *  before an `<li>`…), or ignore (a `<form>` in a form). */
export const IMPLIED_CLOSERS: ReadonlySet<string> = new Set([
	'a',
	'nobr',
	'button',
	'form',
	'li',
	'dd',
	'dt',
	'p',
	'td',
	'th',
	'tr',
	'option',
	'optgroup',
	...[...NAMES].filter(([, n]) => (n & N_CLOSES_P) !== 0).map(([name]) => name)
]);

const SVG_HTML_POINTS: ReadonlySet<string> = new Set(['foreignobject', 'desc', 'title']);
const MATH_TEXT_POINTS: ReadonlySet<string> = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);
/** svg element names the parser writes in camel case: an HTML end tag never matches one. */
const SVG_CAMEL: ReadonlySet<string> = new Set([
	'altglyph',
	'altglyphdef',
	'altglyphitem',
	'animatecolor',
	'animatemotion',
	'animatetransform',
	'clippath',
	'feblend',
	'fecolormatrix',
	'fecomponenttransfer',
	'fecomposite',
	'feconvolvematrix',
	'fediffuselighting',
	'fedisplacementmap',
	'fedistantlight',
	'fedropshadow',
	'feflood',
	'fefunca',
	'fefuncb',
	'fefuncg',
	'fefuncr',
	'fegaussianblur',
	'feimage',
	'femerge',
	'femergenode',
	'femorphology',
	'feoffset',
	'fepointlight',
	'fespecularlighting',
	'fespotlight',
	'fetile',
	'feturbulence',
	'foreignobject',
	'glyphref',
	'lineargradient',
	'radialgradient',
	'textpath'
]);

const SPACE_NAMES: readonly Space[] = [false, false, 'svg', 'math'];

function last(list: readonly number[] | undefined): number {
	return list === undefined || list.length === 0 ? -1 : list[list.length - 1];
}

/**
 * The open elements where a walk is, innermost last. `start` and `end` take each tag (its name in
 * lower case) in document order and leave `cut` (how many elements stayed open before the tag's own)
 * and `pushed` (the tag opened an element, now the innermost); a reader that keeps something per
 * element keeps it in step: drop what is above `cut`, then add one when `pushed`.
 */
export class OpenElements {
	/** How many elements the last tag left open below its own (all of them, for an end tag). */
	cut = 0;
	/** The last start tag opened an element. */
	pushed = false;
	/** The parser ignored the last start tag (a `<form>` inside a form). */
	ignored = false;
	readonly #names: string[] = [];
	readonly #flags: number[] = [];
	readonly #codes: number[] = [];
	readonly #aliases: string[] = [];
	readonly #by_name = new Map<string, number[]>();
	readonly #camel = new Map<string, number[]>();
	readonly #alias = new Map<string, number[]>();
	readonly #special: number[] = [];
	readonly #scope: number[] = [];
	readonly #button: number[] = [];
	readonly #list: number[] = [];
	readonly #html: number[] = [];
	readonly #heading: number[] = [];
	#aliased = 0;

	/** `context`: HTML elements already open around the walk, outermost first. */
	constructor(context: readonly string[] = []) {
		for (const name of context) this.#push(name, 0, html_flags(name), '');
		this.cut = this.#names.length;
	}

	/** How many elements are open. */
	get height(): number {
		return this.#names.length;
	}

	/** The name of the open element at `i` (0: the outermost). */
	name_at(i: number): string {
		return this.#names[i];
	}

	/** Some svg or math element is open. */
	get foreign_open(): boolean {
		return this.#html.length !== this.#names.length;
	}

	/** The innermost element is svg's or math's, and not an integration point: CDATA is text here. */
	get cdata(): boolean {
		const h = this.#flags.length;
		return h !== 0 && (this.#flags[h - 1] & (E_HTML | E_HTML_POINT | E_TEXT_POINT)) === 0;
	}

	/** What text here is: 0 HTML, 2 inside svg, 3 inside math, 4 the text of an svg or math `style`
	 *  or `script` (markup to the browser, never words). */
	text_code(): number {
		const h = this.#flags.length;
		if (h === 0 || (this.#flags[h - 1] & E_HTML) !== 0) return 0;
		const name = this.#names[h - 1];
		return name === 'style' || name === 'script' ? 4 : this.#codes[h - 1];
	}

	/**
	 * A start tag: the space it opens in (`false`: HTML). `self`: it ends `/>`. `raw`: a raw-text
	 * element's name, whose text holds no tag, so one open already as the innermost element is this
	 * one read again (a chunk's carry), never a second. `html_attrs`: a `font` with `color`, `face` or
	 * `size` (it breaks out of svg and math), an `annotation-xml` whose `encoding` is HTML (it holds
	 * HTML). `alias`: the end tag that closes it, when that is not its name (a stand-in).
	 */
	start(name: string, self: boolean, raw: boolean, html_attrs: boolean, alias = ''): Space {
		this.pushed = false;
		this.ignored = false;
		const flags = this.#flags;
		let h = flags.length;
		let code = 0;
		let n = 0;
		if (h !== 0 && (flags[h - 1] & E_HTML) === 0 && this.#foreign_rules(name, h - 1)) {
			n = NAMES.get(name) ?? 0;
			if ((n & N_BREAKS_OUT) !== 0 || (name === 'font' && html_attrs)) {
				while (h !== 0 && (flags[h - 1] & (E_HTML | E_HTML_POINT | E_TEXT_POINT)) === 0) h--;
				this.#cut(h);
			} else code = this.#codes[h - 1];
		}
		if (code === 0) {
			if (name === 'svg') code = 2;
			else if (name === 'math') code = 3;
			else {
				n = NAMES.get(name) ?? 0;
				const k = IMPLIED_CLOSERS.has(name) ? this.#implied(name, n) : -1;
				if (k === IGNORED) {
					this.cut = flags.length;
					this.ignored = true;
					return false;
				}
				if (k !== -1) this.#cut(k);
			}
		}
		h = flags.length;
		this.cut = h;
		if (code === 0) {
			if ((n & N_VOID) !== 0) return false;
			if (raw && h !== 0 && this.#names[h - 1] === name && (flags[h - 1] & E_HTML) !== 0)
				return false;
			this.#push(name, 0, html_flags(name), alias);
		} else {
			if (self) return SPACE_NAMES[code];
			this.#push(name, code, foreign_flags(name, code, html_attrs), alias);
		}
		this.pushed = true;
		return SPACE_NAMES[code];
	}

	/** An end tag: the space it is read in. What it closes, if anything, is closed (`cut`). */
	end(name: string): Space {
		const flags = this.#flags;
		let h = flags.length;
		const read_in = h !== 0 && (flags[h - 1] & E_HTML) === 0 ? this.#codes[h - 1] : 0;
		if (read_in !== 0) {
			if (name === 'p' || name === 'br') {
				while (h !== 0 && (flags[h - 1] & (E_HTML | E_HTML_POINT | E_TEXT_POINT)) === 0) h--;
				this.#cut(h);
			} else {
				const k = Math.max(last(this.#by_name.get(name)), last(this.#camel.get(name)));
				if (k !== -1 && k > last(this.#html)) {
					this.#cut(k);
					this.cut = k;
					return SPACE_NAMES[read_in];
				}
			}
		}
		const k = this.#html_end(name);
		if (k >= 0) this.#cut(k);
		this.cut = flags.length;
		return SPACE_NAMES[read_in];
	}

	/** What an HTML start tag `name` would close before it opens, read where HTML rules hold: the
	 *  index of the outermost element it closes (with all above it), -1 for none, or -2 when the
	 *  parser would ignore the tag. Nothing changes. */
	would_close(name: string): number {
		return IMPLIED_CLOSERS.has(name) ? this.#implied(name, NAMES.get(name) ?? 0) : -1;
	}

	#foreign_rules(name: string, top: number): boolean {
		const f = this.#flags[top];
		if ((f & E_HTML_POINT) !== 0) return false;
		if ((f & E_TEXT_POINT) !== 0) return name === 'mglyph' || name === 'malignmark';
		return !(name === 'svg' && this.#codes[top] === 3 && this.#names[top] === 'annotation-xml');
	}

	#in_scope(index: number, extra: readonly number[] | null): number {
		if (index === -1) return -1;
		const bound = extra === null ? last(this.#scope) : Math.max(last(this.#scope), last(extra));
		return index >= bound ? index : -1;
	}

	#open(name: string): number {
		return last(this.#by_name.get(name));
	}

	#closes(name: string): number {
		const own = last(this.#by_name.get(name));
		return this.#aliased === 0 ? own : Math.max(own, last(this.#alias.get(name)));
	}

	#implied(name: string, n: number): number {
		if (name === 'a' || name === 'nobr' || name === 'button')
			return this.#in_scope(this.#open(name), null);
		if (name === 'form') return this.#in_scope(this.#open('form'), null) === -1 ? -1 : IGNORED;
		if (name === 'li') {
			const li = this.#in_scope(this.#open('li'), this.#list);
			if (li !== -1) return li;
		}
		if (name === 'dd' || name === 'dt') {
			const k = Math.max(
				this.#in_scope(this.#open('dd'), null),
				this.#in_scope(this.#open('dt'), null)
			);
			if (k !== -1) return k;
		}
		if ((n & N_CLOSES_P) !== 0) {
			const p = this.#in_scope(this.#open('p'), this.#button);
			if (p !== -1) return p;
			const top = this.#flags.length - 1;
			if ((n & N_HEADING) !== 0 && top >= 0 && (this.#flags[top] & E_HEADING) !== 0) return top;
		}
		if (name === 'option' || name === 'optgroup') {
			const top = this.#names.length - 1;
			if (top >= 0 && this.#names[top] === 'option') return top;
		}
		if (name === 'td' || name === 'th')
			return Math.max(
				this.#in_scope(this.#open('td'), null),
				this.#in_scope(this.#open('th'), null)
			);
		if (name === 'tr') return this.#in_scope(this.#open('tr'), null);
		return -1;
	}

	#html_end(name: string): number {
		if (name === 'p') return this.#in_scope(this.#closes('p'), this.#button);
		if (name === 'br' || name === 'body' || name === 'html') return -1;
		if (name === 'li') return this.#in_scope(this.#closes('li'), this.#list);
		if (name === 'dd' || name === 'dt') return this.#in_scope(this.#closes(name), null);
		const n = NAMES.get(name) ?? 0;
		if ((n & N_HEADING) !== 0) {
			const k = this.#aliased === 0 ? -1 : last(this.#alias.get(name));
			return this.#in_scope(Math.max(last(this.#heading), k), null);
		}
		if ((n & N_END_IN_SCOPE) !== 0) return this.#in_scope(this.#closes(name), null);
		const k = this.#closes(name);
		if (k === -1) return -1;
		if ((n & N_FORMATTING) !== 0)
			return this.#in_scope(k, null) === -1 || last(this.#special) > k ? -1 : k;
		return k >= last(this.#special) ? k : -1;
	}

	#push(name: string, code: number, f: number, alias: string): void {
		const i = this.#names.length;
		this.#names.push(name);
		this.#flags.push(f);
		this.#codes.push(code);
		this.#aliases.push(alias);
		const map = (f & E_CAMEL) !== 0 ? this.#camel : this.#by_name;
		const list = map.get(name);
		if (list === undefined) map.set(name, [i]);
		else list.push(i);
		if (alias !== '') {
			this.#aliased++;
			const a = this.#alias.get(alias);
			if (a === undefined) this.#alias.set(alias, [i]);
			else a.push(i);
		}
		if ((f & E_SPECIAL) !== 0) this.#special.push(i);
		if ((f & E_SCOPE) !== 0) this.#scope.push(i);
		if ((f & E_BUTTON) !== 0) this.#button.push(i);
		if ((f & E_LIST) !== 0) this.#list.push(i);
		if ((f & E_HEADING) !== 0) this.#heading.push(i);
		if ((f & E_HTML) !== 0) this.#html.push(i);
	}

	#cut(k: number): void {
		const names = this.#names;
		const flags = this.#flags;
		const aliases = this.#aliases;
		for (let j = names.length - 1; j >= k; j--) {
			const f = flags.pop()!;
			const name = names.pop()!;
			((f & E_CAMEL) !== 0 ? this.#camel : this.#by_name).get(name)!.pop();
			const alias = aliases.pop()!;
			if (alias !== '') {
				this.#aliased--;
				this.#alias.get(alias)!.pop();
			}
			this.#codes.pop();
			if ((f & E_SPECIAL) !== 0) this.#special.pop();
			if ((f & E_SCOPE) !== 0) this.#scope.pop();
			if ((f & E_BUTTON) !== 0) this.#button.pop();
			if ((f & E_LIST) !== 0) this.#list.pop();
			if ((f & E_HEADING) !== 0) this.#heading.pop();
			if ((f & E_HTML) !== 0) this.#html.pop();
		}
	}
}

function html_flags(name: string): number {
	const n = NAMES.get(name) ?? 0;
	let f = E_HTML;
	if ((n & N_SPECIAL) !== 0) f |= E_SPECIAL;
	if ((n & N_SCOPE) !== 0) f |= E_SCOPE;
	if ((n & N_LIST) !== 0) f |= E_LIST;
	if ((n & N_HEADING) !== 0) f |= E_HEADING;
	if (name === 'button') f |= E_BUTTON;
	return f;
}

function foreign_flags(name: string, code: number, html_attrs: boolean): number {
	if (code === 2) {
		let f = SVG_CAMEL.has(name) ? E_CAMEL : 0;
		if (SVG_HTML_POINTS.has(name)) f |= E_HTML_POINT | E_SPECIAL | E_SCOPE;
		return f;
	}
	if (MATH_TEXT_POINTS.has(name)) return E_TEXT_POINT | E_SPECIAL | E_SCOPE;
	if (name === 'annotation-xml') return E_SPECIAL | E_SCOPE | (html_attrs ? E_HTML_POINT : 0);
	return 0;
}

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
const E_FORMATTING = 512;
const E_MARKER = 1024;
const E_WALL = 2048;
const E_TABLE_SCOPE = 4096;
const E_VBODY = 8192;
const E_VROW = 16384;
const E_MARKED = 32768;

const IGNORED = -2;
const THEN_IGNORE = 1;
const THEN_FORM = 2;
const THEN_TAKE_OUT = 3;
const THEN_ADOPTED = 4;
const ADOPTION_ROUNDS = 8;

const MARKERS: ReadonlySet<string> = new Set([
	'applet',
	'object',
	'marquee',
	'template',
	'td',
	'th',
	'caption'
]);
const HEAD_CONTENT: ReadonlySet<string> = new Set([
	'base',
	'basefont',
	'bgsound',
	'link',
	'meta',
	'title',
	'noscript',
	'noframes',
	'style',
	'script',
	'template'
]);
const TABLE_ENDS: ReadonlySet<string> = new Set([
	'table',
	'tbody',
	'thead',
	'tfoot',
	'tr',
	'td',
	'th',
	'caption',
	'colgroup'
]);
const FOSTER_TOPS: ReadonlySet<string> = new Set(['table', 'tbody', 'thead', 'tfoot', 'tr']);
const IN_TABLE: ReadonlySet<string> = new Set([
	'caption',
	'colgroup',
	'col',
	'tbody',
	'thead',
	'tfoot',
	'tr',
	'td',
	'th',
	'table',
	'style',
	'script',
	'template',
	'form'
]);
const IMPLIED_ENDS: ReadonlySet<string> = new Set([
	'dd',
	'dt',
	'li',
	'optgroup',
	'option',
	'p',
	'rb',
	'rp',
	'rt',
	'rtc'
]);
const BODIES: ReadonlySet<string> = new Set(['tbody', 'thead', 'tfoot']);
const CELLS: ReadonlySet<string> = new Set(['td', 'th', 'caption']);
const TABLE_MODES: readonly string[] = [
	'td',
	'th',
	'caption',
	'table',
	'tbody',
	'thead',
	'tfoot',
	'tr',
	'template',
	'html'
];

function table(groups: readonly (readonly [number, readonly string[]])[]): Map<string, number> {
	const t = new Map<string, number>();
	for (const [flag, names] of groups) for (const n of names) t.set(n, (t.get(n) ?? 0) | flag);
	return t;
}

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'];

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
	[
		N_SCOPE,
		['applet', 'caption', 'html', 'table', 'td', 'th', 'marquee', 'object', 'select', 'template']
	],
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
			'object',
			'select'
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
	'tbody',
	'thead',
	'tfoot',
	'caption',
	'colgroup',
	'col',
	...[...NAMES].filter(([, n]) => (n & N_CLOSES_P) !== 0).map(([name]) => name)
]);

const PLANNED: ReadonlySet<string> = new Set([
	...IMPLIED_CLOSERS,
	...TABLE_ENDS,
	'col',
	'html',
	'head',
	'body',
	'frameset',
	'frame',
	'form',
	'select',
	'input',
	'rb',
	'rtc',
	'rp',
	'rt'
]);

const SVG_HTML_POINTS: ReadonlySet<string> = new Set(['foreignobject', 'desc', 'title']);
const MATH_TEXT_POINTS: ReadonlySet<string> = new Set(['mi', 'mo', 'mn', 'ms', 'mtext']);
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

const NO_NAMES: readonly string[] = [];

// @why in the HTML spec's in-body rules every start tag but these first opens again the formatting elements a closing tag cut, as text does (test: ../rewrite/test/browser/html-oracle.test.ts › seeded inputs around svg and math integration points and formatting reopened after </p>: where the model is sure, it reads what this engine reads)
const KEEPS_CUT: ReadonlySet<string> = new Set([
	'html',
	'head',
	'body',
	'frameset',
	'frame',
	'base',
	'basefont',
	'bgsound',
	'link',
	'meta',
	'noframes',
	'script',
	'style',
	'template',
	'title',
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
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'pre',
	'listing',
	'form',
	'li',
	'dd',
	'dt',
	'plaintext',
	'table',
	'hr',
	'textarea',
	'iframe',
	'noembed',
	'noscript',
	'caption',
	'col',
	'colgroup',
	'tbody',
	'td',
	'tfoot',
	'th',
	'thead',
	'tr',
	'rb',
	'rtc',
	'rp',
	'rt',
	'param',
	'source',
	'track'
]);

function drop(list: number[], k: number): void {
	list.splice(list.lastIndexOf(k), 1);
}

function remove_at(list: number[], j: number): void {
	const n = list.length - 1;
	for (let i = j; i < n; i++) list[i] = list[i + 1];
	list.length = n;
}

function last_of(list: readonly string[]): string {
	return list.length === 0 ? '' : list[list.length - 1];
}

function blank(html: string, from: number, to: number): boolean {
	for (let i = from; i < to; i++) {
		const c = html.charCodeAt(i);
		if (c !== 0 && c !== 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13) return false;
	}
	return true;
}

function template_mode(name: string): string {
	if (name === 'caption' || name === 'colgroup' || BODIES.has(name)) return 'table';
	if (name === 'col') return 'colgroup';
	if (name === 'tr') return 'tbody';
	if (name === 'td' || name === 'th') return 'row';
	return 'body';
}

const TEMPLATE_TABLE_MODES: ReadonlyMap<string, string> = new Map([
	['table', 'table'],
	['tbody', 'tbody'],
	['row', 'tr'],
	['colgroup', 'colgroup']
]);

const ROW_MODES: ReadonlyMap<string, string> = new Map([
	['tr', 'row'],
	['tbody', 'tbody'],
	['thead', 'tbody'],
	['tfoot', 'tbody'],
	['colgroup', 'colgroup']
]);

function template_takes(mode: string, name: string): number {
	if (mode === 'table') {
		if (name === 'caption' || name === 'colgroup' || BODIES.has(name)) return 1;
		return name === 'table' ? 0 : -1;
	}
	if (mode === 'tbody') {
		if (name === 'tr') return 1;
		return name === 'td' || name === 'th' ? -1 : 0;
	}
	if (mode === 'row') return name === 'td' || name === 'th' ? 1 : 0;
	if (mode === 'colgroup') return name === 'col' ? 1 : 0;
	return 0;
}

function last(list: readonly number[] | undefined): number {
	return list === undefined || list.length === 0 ? -1 : list[list.length - 1];
}

function breaks_out(name: string, n: number, html: boolean): boolean {
	return (n & N_BREAKS_OUT) !== 0 || (name === 'font' && html);
}

function above(list: readonly number[], k: number): number {
	let i = list.length;
	while (i !== 0 && list[i - 1] > k) i--;
	return list.length - i;
}

/** Is `name` an HTML formatting element (one the browser opens again after a tag cut it)? */
export function is_formatting(name: string): boolean {
	return ((NAMES.get(name) ?? 0) & N_FORMATTING) !== 0;
}

/** `OpenElements.start`'s `attrs`: the tag carries what makes it HTML to svg and math (a `font`'s
 *  `color`, `face` or `size`, an `annotation-xml`'s HTML `encoding`). */
export const ATTRS_HTML = 1;
/** `OpenElements.start`'s `attrs`: the tag carries a mark the browser may copy or drop: an `og-`
 *  attribute on a `body` or `html`, an `og-h` on a formatting element or a table part. */
export const ATTRS_MARK = 2;
/** `OpenElements.start`'s `attrs`: an `<input>` whose `type` is `hidden`, which a table keeps. */
export const ATTRS_HIDDEN = 4;

/**
 * The parser's stack of open elements where a walk of HTML text is, innermost last: one model for
 * every reader of the tag walk (./markup-walk.ts). It knows the closes a start tag implies (`<p>`
 * before a `<div>`), the HTML tags that break out of svg and math, the integration points where HTML
 * rules come back, and the end tags the browser matches, ignores, or lets close what sits above
 * them. Each tag costs the same whatever the depth.
 *
 * `start` and `end` take each tag (its name in lower case) in document order and leave `cut` (how
 * many elements stayed open before the tag's own) and `pushed` (the tag opened an element, now the
 * innermost); a reader that keeps something per element keeps it in step: drop what is above `cut`,
 * then add one when `pushed`. A `</form>` with elements open inside the form takes the form out
 * (`taken_out`), as an `<a>` start or end tag does the `<a>` it adopts away past a block: it keeps
 * its place in the count, with no name. That take-out is the browser's whole adoption only where
 * nothing but blocks, fewer than eight, sits above the `<a>`; anywhere else the browser also drops
 * or copies what sits there, and the model takes the `<a>` out alone and is `unsure`.
 *
 * Where the browser opens again a formatting element a closing tag cut (the `<b>` of `<p><b>x</p>y`),
 * the model keeps it out of the count but knows it is there: it is the innermost element until a
 * tag opens inside it (`text` takes the text that opens it). It is not the browser's whole tree
 * builder: where the browser would close such an element, or adopt one across more than blocks, the
 * model goes on `unsure` (and names why). Unsure matters once svg or math depends on it: from that tag on the walk
 * is `contested`, and what it reads there is not to be trusted.
 */
export class OpenElements {
	/** How many elements the last tag left open below its own (all of them, for an end tag). */
	cut = 0;
	/** The last start tag opened an element. */
	pushed = false;
	/** The parser ignored the last start tag (a `<form>` inside a form). */
	ignored = false;
	/** The last tag took this element out from under elements it left open (a `</form>` with a
	 *  `<span>` open inside the form, or an `<a>` or `</a>` that adopts an `<a>` away past a `<div>`):
	 *  it stays in the count, with no name (-1: none). */
	taken_out = -1;
	/** Why the model may no longer hold the browser's elements (`''`: it does). */
	unsure = '';
	/** Where the browser's tree may stand apart from the model's: -1 nowhere; the index of the table
	 *  the browser moved content out of, a doubt that ends when that table closes; -2 after any other
	 *  unsure step, a doubt that never ends. */
	doubt = -1;
	/** How many times `doubt` has begun. An adoption the model holds exactly (see `taken_out`) counts
	 *  as one that ends at once: the browser rebuilds what was open around it, never what opens
	 *  after. */
	doubts = 0;
	/** Why the last doubt began. */
	doubt_why = '';
	/** Why the walk may read markup apart from the browser from here on (`''`: it reads alike). */
	contested = '';
	/** The parser took a `</body>` or `</html>` with the body open and in scope: what follows comes
	 *  after the page's body, though the browser puts it back in the body element. */
	body_ended = false;
	readonly #names: string[] = [];
	readonly #flags: number[] = [];
	readonly #codes: number[] = [];
	readonly #aliases: string[] = [];
	readonly #by_name = new Map<string, number[]>();
	readonly #foreign = new Map<string, number[]>();
	#marked = false;
	#marked_open = 0;
	readonly #template_modes: string[] = [];
	#hidden = false;
	readonly #phantoms: string[] = [];
	readonly #phantom_levels: number[] = [];
	readonly #phantom_at: number[] = [];
	readonly #phantom_seq: number[] = [];
	readonly #phantom_names = new Map<string, number>();
	#reopened_at = -1;
	#after_body = false;
	readonly #camel = new Map<string, number[]>();
	readonly #alias = new Map<string, number[]>();
	readonly #special: number[] = [];
	readonly #scope: number[] = [];
	readonly #button: number[] = [];
	readonly #list: number[] = [];
	readonly #html: number[] = [];
	readonly #heading: number[] = [];
	readonly #wall: number[] = [];
	readonly #table_scope: number[] = [];
	/** How many markers the browser's list of formatting elements holds: each marker element adds
	 *  one as it opens, and only the steps that clear the list back to its last marker take one
	 *  away, so a marker can outlive its element (a `</template>` that also closes a `<marquee>`). */
	#markers = 0;
	/** Per open element (by its index, kept only while it is open): how many markers the list held
	 *  as it opened, and for a formatting element where it entered the list (a count that only
	 *  grows). */
	readonly #seqs: number[] = [];
	readonly #levels: number[] = [];
	#seq = 0;
	#aliased = 0;
	#form = false;
	#own = -1;
	#then = 0;
	#modeless = false;
	#modeless_plan = false;
	#started: boolean;
	#body_seen: boolean;
	#tag = '';
	#end_tag = false;
	#why = '';
	#mark_at = -1;
	#mark_set = 0;
	#mark_clear = 0;

	/** `context`: HTML elements already open around the walk, outermost first. `form`: the parser
	 *  keeps a form it saw, open or not (see {@link OpenElements.form}). */
	constructor(context: readonly string[] = [], form = false) {
		for (const name of context) this.#push(name, 0, html_flags(name, NAMES.get(name) ?? 0), '');
		if (form) this.#form = true;
		this.cut = this.#names.length;
		this.#started = context.length !== 0;
		this.#body_seen = context.includes('body');
	}

	/** The parser keeps a form it saw (its form element pointer): a `<form>` outside a template is
	 *  ignored until a `</form>` lets it go, even after the form itself was closed. */
	get form(): boolean {
		return this.#form;
	}

	/** How many HTML templates are open. */
	get templates(): number {
		return this.#template_modes.length;
	}

	/** How many elements are open. */
	get height(): number {
		return this.#names.length;
	}

	/** The name of the open element at `i` (0: the outermost). */
	name_at(i: number): string {
		return this.#names[i];
	}

	/** The formatting elements the browser opened again between the open elements at `i - 1` and
	 *  `i` (at `height`: around what opens next), outermost first. The count leaves them out. */
	reopened(i: number): readonly string[] {
		if (this.#reopened_at === -1) return NO_NAMES;
		const at = this.#phantom_at;
		let out: string[] | null = null;
		for (let j = 0; j < at.length; j++) if (at[j] === i) (out ??= []).push(this.#phantoms[j]);
		return out ?? NO_NAMES;
	}

	/** The innermost open element an end tag cannot close past (a `<p>`, a `<div>`, a `<table>`…),
	 *  or `''`. */
	get innermost_special(): string {
		const k = last(this.#special);
		return k === -1 ? '' : this.#names[k];
	}

	/** Some svg or math element is open. */
	get foreign_open(): boolean {
		return this.#html.length !== this.#names.length;
	}

	/** The innermost element is svg's or math's, and not an integration point: CDATA is text here. */
	get cdata(): boolean {
		const h = this.#flags.length;
		return (
			h !== 0 &&
			this.#reopened_at !== h &&
			(this.#flags[h - 1] & (E_HTML | E_HTML_POINT | E_TEXT_POINT)) === 0
		);
	}

	/** The innermost element is an integration point of svg or math (a `foreignObject`, an `mi`…),
	 *  where engines read a CDATA section apart. */
	get at_point(): boolean {
		const h = this.#flags.length;
		const f = h === 0 || this.#reopened_at === h ? E_HTML : this.#flags[h - 1];
		return (f & E_HTML) === 0 && (f & (E_HTML_POINT | E_TEXT_POINT)) !== 0;
	}

	/** The walk met markup the engines themselves read apart (`why`): it is contested from here. */
	contest(why: string): void {
		if (this.contested === '') this.contested = why;
	}

	/** What text here is: 0 HTML, 2 inside svg, 3 inside math, 4 the text of an svg or math `style`
	 *  or `script` (markup to the browser, never words). */
	text_code(): number {
		const h = this.#flags.length;
		if (h === 0 || this.#reopened_at === h || (this.#flags[h - 1] & E_HTML) !== 0) return 0;
		const name = this.#names[h - 1];
		return name === 'style' || name === 'script' ? 4 : this.#codes[h - 1];
	}

	/** Text (`html` from `from` to `to`) where the walk is: in HTML, the browser first opens again
	 *  the formatting elements a closing tag cut (`<b>` after `<p><b>x</p>`). */
	text(html: string, from: number, to: number): void {
		if (this.#after_body) this.#outside_body();
		if (!blank(html, from, to)) {
			if (this.#top_html() === 'colgroup') this.#cut(this.#names.length - 1, -1);
			if (this.#fosters())
				this.#unsure(
					`text in a <${this.#names[this.#names.length - 1]}>, which the browser moves before the table`,
					this.#html_last('table')
				);
		}
		const at = this.#phantom_at;
		const n = at.length;
		if (n === 0 || at[n - 1] !== -1 || this.#phantom_levels[n - 1] !== this.#markers) return;
		const h = this.#flags.length;
		const f = h === 0 || this.#reopened_at === h ? E_HTML : this.#flags[h - 1];
		if ((f & (E_HTML | E_HTML_POINT | E_TEXT_POINT)) === 0) return;
		let space = true;
		let words = false;
		for (let i = from; i < to; i++) {
			const c = html.charCodeAt(i);
			if (c === 0) continue;
			words = true;
			if (c !== 32 && c !== 9 && c !== 10 && c !== 12 && c !== 13) {
				space = false;
				break;
			}
		}
		if (!words) return;
		if (space && h !== 0 && this.#reopened_at !== h) {
			const top = this.#names[h - 1];
			if ((f & E_HTML) !== 0 && (top === 'table' || top === 'tr' || BODIES.has(top))) return;
		}
		this.#reopen_cut();
	}

	/** A comment where the walk is: right after `</body>` or `</html>` with elements still open in
	 *  the body, the browser puts it (and a mark written before the next text) outside them. */
	comment(): void {
		if (this.#after_body) this.#outside_body();
	}

	#outside_body(): void {
		this.contest(
			'a comment or text after </body> with elements open, which the browser reads apart'
		);
	}

	/**
	 * A start tag: the space it opens in (`false`: HTML). `self`: it ends `/>`. `raw`: a raw-text
	 * element's name, whose text holds no tag, so one open already as the innermost element is this
	 * one read again (a chunk's carry), never a second. `attrs`: {@link ATTRS_HTML} and
	 * {@link ATTRS_MARK} bits (a second `body`'s or `html`'s attributes go on the first; a formatting
	 * element the browser opens again is a copy, attributes and all). `alias`: the end tag that closes it, when that is not its name (a stand-in).
	 */
	start(name: string, self: boolean, raw: boolean, attrs: number, alias = ''): Space {
		this.#after_body = false;
		this.pushed = false;
		this.ignored = false;
		this.taken_out = -1;
		this.#tag = name;
		this.#end_tag = false;
		if ((name === 'a' || name === 'nobr') && this.#phantom_names.has(name)) this.#reopen();
		const was_foreign = this.#html.length !== this.#names.length;
		this.#marked = (attrs & ATTRS_MARK) !== 0;
		this.#hidden = (attrs & ATTRS_HIDDEN) !== 0;
		const modes = this.#template_modes;
		const t = modes.length - 1;
		const first = t >= 0 && modes[t] === '' && (name === 'noscript' || !HEAD_CONTENT.has(name));
		const space = this.#start(name, self, raw, (attrs & ATTRS_HTML) !== 0, alias);
		if (first && t < modes.length) modes[t] = template_mode(name);
		this.#started = true;
		if (this.ignored && this.#marked && (name === 'body' || name === 'html'))
			this.contest(
				`a second <${name}> with an og- attribute, which the browser copies onto the first`
			);
		if (
			this.unsure !== '' &&
			this.contested === '' &&
			(was_foreign || space !== false || this.ignored || (raw && this.#modeless))
		)
			this.#doubt();
		return space;
	}

	#start(name: string, self: boolean, raw: boolean, html_attrs: boolean, alias: string): Space {
		const flags = this.#flags;
		let h = flags.length;
		let code = 0;
		let n = 0;
		if (this.#foreign_here(name)) {
			n = NAMES.get(name) ?? 0;
			if (breaks_out(name, n, html_attrs)) {
				while (h !== 0 && (flags[h - 1] & (E_HTML | E_HTML_POINT | E_TEXT_POINT)) === 0) h--;
				this.#cut(h, -1);
			} else code = this.#codes[h - 1];
		}
		if (code === 0) {
			this.#leave_head_or_colgroup(name);
			h = flags.length;
			if (name !== 'col' && name !== 'template' && this.#columns_only()) {
				if (!raw) {
					this.cut = h;
					this.ignored = true;
					return false;
				}
				this.#unsure(
					`a <${name}> in a <template> of columns, which the browser drops, so what follows is not raw text`
				);
			}
			if (this.#fosters() && !IN_TABLE.has(name) && !(name === 'input' && this.#hidden))
				this.#unsure(
					`a <${name}> in a <${this.#names[h - 1]}>, which the browser moves before the table`,
					this.#html_last('table')
				);
			if (name === 'svg') code = 2;
			else if (name === 'math') code = 3;
			else {
				n = NAMES.get(name) ?? 0;
				if (name === 'image') n |= N_VOID;
				const k = this.#plan(name, n);
				const own = this.#own;
				const then = this.#then;
				this.#take_plan();
				if (then < THEN_TAKE_OUT) {
					if (k >= 0) this.#cut(k, own);
				} else this.#adopted(k, then, name);
				if (k === IGNORED || then === THEN_IGNORE) {
					this.cut = flags.length;
					this.ignored = true;
					return false;
				}
				if (then === THEN_FORM) {
					this.#form = true;
					n |= N_VOID;
				}
				if (name === 'selectedcontent')
					this.contest('a <selectedcontent>, which some engines fill with a copy of an option');
			}
			if (!KEEPS_CUT.has(name)) this.#reopen_cut();
			if (
				(n & N_FORMATTING) !== 0 &&
				(this.#by_name.get(name)?.length ?? 0) + (this.#phantom_names.get(name) ?? 0) >= 3
			) {
				this.#unsure(`a fourth <${name}>, which the browser may drop from its formatting elements`);
				const names = this.#phantoms;
				let j = 0;
				while (j !== names.length && names[j] !== name) j++;
				if (j !== names.length) {
					names.splice(j, 1);
					this.#phantom_levels.splice(j, 1);
					this.#phantom_at.splice(j, 1);
					remove_at(this.#phantom_seq, j);
					const c = this.#phantom_names.get(name)! - 1;
					if (c === 0) this.#phantom_names.delete(name);
					else this.#phantom_names.set(name, c);
					const at = this.#phantom_at;
					let v = at.length;
					while (v !== 0 && at[v - 1] === -1) v--;
					this.#reopened_at = v === 0 ? -1 : at[v - 1];
				}
			}
			if (!HEAD_CONTENT.has(name) && name !== 'html' && name !== 'head') this.#body_seen = true;
		}
		h = flags.length;
		this.cut = h;
		if (code === 0) {
			if ((n & N_VOID) !== 0) return false;
			if (raw && h !== 0 && this.#names[h - 1] === name && (flags[h - 1] & E_HTML) !== 0)
				return false;
			let f = html_flags(name, n);
			if (this.#marked && (f & E_FORMATTING) !== 0) {
				f |= E_MARKED;
				this.#marked_open++;
				if (this.unsure !== '') this.#copies(this.unsure);
			}
			this.#push(name, 0, f, alias);
		} else {
			if (self) return SPACE_NAMES[code];
			this.#push(name, code, foreign_flags(name, code, html_attrs), alias);
		}
		this.pushed = true;
		return SPACE_NAMES[code];
	}

	/** An end tag: the space it is read in. What it closes, if anything, is closed (`cut`). */
	end(name: string): Space {
		this.#tag = name;
		this.#end_tag = true;
		this.taken_out = -1;
		this.#after_body = false;
		if (this.#phantom_names.has(name)) this.#reopen();
		const was_foreign = this.#html.length !== this.#names.length;
		const space = this.#end(name);
		if (this.unsure !== '' && this.contested === '' && was_foreign) this.#doubt();
		return space;
	}

	#end(name: string): Space {
		const flags = this.#flags;
		let h = flags.length;
		const read_in =
			h !== 0 && this.#reopened_at !== h && (flags[h - 1] & E_HTML) === 0 ? this.#codes[h - 1] : 0;
		if (read_in !== 0) {
			if (name === 'p' || name === 'br') {
				while (h !== 0 && (flags[h - 1] & (E_HTML | E_HTML_POINT | E_TEXT_POINT)) === 0) h--;
				if (h !== 0 && (flags[h - 1] & E_HTML) === 0)
					this.contest(`a </${name}> at an svg or math integration point`);
				this.#cut(h, -1);
			} else {
				const camel = last(this.#camel.get(name));
				const k = Math.max(last(this.#foreign.get(name)), camel);
				if (k !== -1 && k > last(this.#html) && k >= this.#reopened_at) {
					if (k === camel && read_in !== 2)
						this.contest(`a </${name}> read in math that closes the svg <${name}>`);
					this.#cut(k, k);
					this.cut = k;
					return SPACE_NAMES[read_in];
				}
			}
		}
		const k = this.#html_end(name);
		if (read_in === 2 && k >= 0 && SVG_CAMEL.has(name))
			this.contest(`a </${name}> in svg that closes an HTML <${name}>`);
		const own = this.#own;
		const then = this.#then;
		this.#take_plan();
		if (then < THEN_TAKE_OUT) {
			if (k >= 0) this.#cut(k, own);
		} else this.#adopted(k, then, `/${name}`);
		this.cut = flags.length;
		return SPACE_NAMES[read_in];
	}

	/** Would a start tag `name` be read by HTML rules here (`start` would return `false`)? `html`: the
	 *  tag carries {@link ATTRS_HTML}. Nothing changes. */
	opens_html(name: string, html: boolean): boolean {
		if (this.#foreign_here(name)) return breaks_out(name, NAMES.get(name) ?? 0, html);
		return name !== 'svg' && name !== 'math';
	}

	#foreign_here(name: string): boolean {
		const h = this.#flags.length;
		return (
			h !== 0 &&
			this.#reopened_at !== h &&
			(this.#flags[h - 1] & E_HTML) === 0 &&
			this.#foreign_rules(name, h - 1)
		);
	}

	/** What an HTML start tag `name` would close before it opens, read where HTML rules hold: the
	 *  index of the outermost element it closes (with all above it, or alone when it adopts that one
	 *  away past a block, see `taken_out`), -1 for none, or -2 when the parser would ignore the tag.
	 *  Nothing changes. */
	would_close(name: string): number {
		if (!IMPLIED_CLOSERS.has(name)) return -1;
		const k = this.#plan(name, NAMES.get(name) ?? 0);
		this.#drop_plan();
		return k;
	}

	#unsure(why: string, table = -1): void {
		if (this.unsure === '') this.unsure = why;
		if (this.doubt === -1) {
			this.doubts++;
			this.doubt_why = why;
		}
		if (table < 0) this.doubt = -2;
		else if (this.doubt === -1 || table < this.doubt) this.doubt = table;
		if (this.#marked_open !== 0) this.#copies(why);
	}

	#fosters(): boolean {
		const h = this.#flags.length;
		return (
			h !== 0 &&
			this.#reopened_at !== h &&
			(this.#flags[h - 1] & E_HTML) !== 0 &&
			FOSTER_TOPS.has(this.#names[h - 1])
		);
	}

	#copies(why: string): void {
		this.contest(`${why}, with a formatting element open whose mark the browser may copy`);
	}

	#reopen(): void {
		this.#unsure(`the browser closes a <${this.#tag}> it opened again`);
	}

	#reopen_cut(): void {
		const at = this.#phantom_at;
		const levels = this.#phantom_levels;
		const level = this.#markers;
		let i = at.length;
		if (i === 0 || at[i - 1] !== -1 || levels[i - 1] !== level) return;
		const mode = this.#open('select') !== -1 ? 'select' : this.#table_mode();
		if (mode === 'select' || mode === 'table' || mode === 'tr' || BODIES.has(mode)) {
			this.#unsure(`a formatting element the browser opens again inside a <${mode}>`);
			return;
		}
		const h = this.#flags.length;
		while (i !== 0 && at[i - 1] === -1 && levels[i - 1] === level) at[--i] = h;
		this.#reopened_at = h;
	}

	// @why a <template> of table parts is read in the table mode its first part chose (test: test/open-elements-adoption.test.ts › a <form> in a <template> of table rows is read as in a table)
	#table_mode(): string {
		let at = -1;
		for (const name of TABLE_MODES) at = Math.max(at, last(this.#by_name.get(name)));
		if (at === -1) return '';
		const name = this.#names[at];
		return name === 'template'
			? (TEMPLATE_TABLE_MODES.get(last_of(this.#template_modes)) ?? name)
			: name;
	}

	#doubt(): void {
		this.contested = `${this.unsure}, before <${this.#end_tag ? '/' : ''}${this.#tag}>`;
	}

	#take_plan(): void {
		if (this.#why !== '') this.#unsure(this.#why);
		if (this.#modeless_plan) this.#modeless = true;
		if (this.#mark_at !== -1) {
			const f = this.#flags;
			f[this.#mark_at] = (f[this.#mark_at] & ~this.#mark_clear) | this.#mark_set;
		}
		this.#drop_plan();
	}

	#drop_plan(): void {
		this.#why = '';
		this.#modeless_plan = false;
		this.#own = -1;
		this.#then = 0;
		this.#mark_at = -1;
		this.#mark_set = 0;
		this.#mark_clear = 0;
	}

	#mark(at: number, set: number, clear: number): void {
		this.#mark_at = at;
		this.#mark_set = set;
		this.#mark_clear = clear;
	}

	#top_html(): string {
		const h = this.#names.length;
		if (h !== 0 && this.#reopened_at === h) {
			const at = this.#phantom_at;
			let i = at.length - 1;
			while (at[i] !== h) i--;
			return this.#phantoms[i];
		}
		return h !== 0 && (this.#flags[h - 1] & E_HTML) !== 0 ? this.#names[h - 1] : '';
	}

	#leave_head_or_colgroup(name: string): void {
		const top = this.#top_html();
		if (top === 'head' && !HEAD_CONTENT.has(name) && name !== 'html' && name !== 'head')
			this.#cut(this.#names.length - 1, -1);
		else if (top === 'colgroup' && name !== 'col' && name !== 'template')
			this.#cut(this.#names.length - 1, -1);
	}

	#columns_only(): boolean {
		const h = this.#names.length;
		return (
			h !== 0 &&
			this.#names[h - 1] === 'template' &&
			(this.#flags[h - 1] & E_HTML) !== 0 &&
			last_of(this.#template_modes) === 'colgroup'
		);
	}

	#bare(): boolean {
		const h = this.#names.length;
		if (h === 0) return !this.#started;
		const names = this.#names;
		return names[0] === 'html' && (h === 1 || (h === 2 && names[1] === 'head'));
	}

	#plan(name: string, n: number): number {
		this.#drop_plan();
		if (!PLANNED.has(name)) return -1;
		const h = this.#names.length;
		if (name === 'html') return this.#started || h !== 0 ? IGNORED : -1;
		if (name === 'head') {
			if (this.#body_seen || !this.#bare() || this.#open('head') !== -1) return IGNORED;
			return -1;
		}
		if (name === 'body') {
			if (this.#body_seen || !this.#bare()) return IGNORED;
			return this.#top_html() === 'head' ? h - 1 : -1;
		}
		if (name === 'frameset') {
			this.#why = 'a <frameset>';
			this.#modeless_plan = true;
			return IGNORED;
		}
		if (name === 'frame') return IGNORED;
		if (TABLE_ENDS.has(name) || name === 'col') return this.#table_start(name);
		if (name === 'form') {
			const template = this.#open('template') !== -1;
			const mode = this.#table_mode();
			if (mode === 'table' || mode === 'tr' || BODIES.has(mode)) {
				if (template) {
					this.#why = 'a <form> in a table inside a <template>, which engines build apart';
					return IGNORED;
				}
				if (this.#form) return IGNORED;
				this.#then = THEN_FORM;
				return -1;
			}
			if (!template && this.#form) return IGNORED;
		}
		const select =
			name === 'select' ||
			name === 'input' ||
			name === 'option' ||
			name === 'optgroup' ||
			name === 'hr'
				? this.#in_scope(this.#open('select'), null)
				: -1;
		if (select !== -1) {
			if (name === 'select') this.#then = THEN_IGNORE;
			if (name === 'select' || name === 'input') return select;
			if (name === 'option' || name === 'optgroup' || name === 'hr') {
				const h = this.#names.length;
				let top = h;
				if (name === 'hr') {
					const p = this.#in_scope(this.#open('p'), this.#button);
					if (p !== -1) top = p;
				}
				while (
					top !== 0 &&
					top !== this.#reopened_at &&
					this.#implied_end(top - 1, name === 'option')
				)
					top--;
				return top < h ? top : -1;
			}
		}
		if (name === 'rb' || name === 'rtc' || name === 'rp' || name === 'rt') {
			const top = this.#top_html();
			if (
				IMPLIED_ENDS.has(top) &&
				!(top === 'rtc' && (name === 'rp' || name === 'rt')) &&
				this.#in_scope(this.#open('ruby'), null) !== -1
			)
				this.#why = `a <${name}> closing <${top}>`;
			return -1;
		}
		return IMPLIED_CLOSERS.has(name) ? this.#implied(name, n) : -1;
	}

	#table_start(name: string): number {
		const names = this.#names;
		const h = names.length;
		const ts = last(this.#table_scope);
		if (ts === -1 || names[ts] === 'html') {
			if (name === 'table') return this.#implied(name, NAMES.get(name) ?? 0);
			if (h === 0 && !this.#started) {
				this.#why = `a <${name}> at the start of a fragment`;
				this.#modeless_plan = name === 'col';
				return -1;
			}
			return IGNORED;
		}
		if (names[ts] === 'template') {
			const first = last_of(this.#template_modes);
			const mode = first === '' && ts === h - 1 ? template_mode(name) : first;
			if (mode === 'body' && name === 'table') return this.#implied(name, NAMES.get(name) ?? 0);
			if (mode === 'body' || ts === h - 1) {
				const takes = template_takes(mode, name);
				if (takes === 0) return IGNORED;
				if (takes === 1) {
					this.#modeless_plan = name === 'col';
					return -1;
				}
			} else if (
				(this.#flags[h - 1] & E_HTML) !== 0 &&
				template_takes(ROW_MODES.get(names[h - 1]) ?? '', name) === 1
			) {
				this.#modeless_plan = name === 'col';
				return -1;
			}
			if (this.#marked)
				this.contest(`a marked <${name}> in a <template>, which the browser may drop`);
			this.#why = `a <${name}> in a <template>`;
			this.#modeless_plan = name === 'col';
			return -1;
		}
		const above = (k: number) => (k < h ? k : -1);
		if (name === 'table') {
			const mode = this.#table_mode();
			if (mode === 'table' || mode === 'tr' || BODIES.has(mode))
				this.#why = `a <table> where the parser reads a <${mode}>`;
			return this.#implied(name, NAMES.get(name) ?? 0);
		}
		if (name === 'col' && this.#top_html() === 'colgroup') return -1;
		if (name !== 'tr' && name !== 'td' && name !== 'th') {
			this.#mark(ts, 0, E_VBODY | E_VROW);
			return above(ts + 1);
		}
		const row = this.#html_last('tr');
		const body = Math.max(
			this.#html_last('tbody'),
			this.#html_last('thead'),
			this.#html_last('tfoot')
		);
		if (name === 'tr') {
			if (row > ts) return row;
			if (body > ts) {
				this.#mark(body, 0, E_VROW);
				return above(body + 1);
			}
			this.#mark(ts, E_VBODY, E_VROW);
			return above(ts + 1);
		}
		const cell = Math.max(this.#html_last('td'), this.#html_last('th'));
		if (cell > ts) return cell;
		if (row > ts) return above(row + 1);
		if (body > ts) {
			this.#mark(body, E_VROW, 0);
			return above(body + 1);
		}
		this.#mark(ts, E_VBODY | E_VROW, 0);
		return above(ts + 1);
	}

	#table_end(name: string): number {
		const names = this.#names;
		const h = names.length;
		const ts = last(this.#table_scope);
		const k = this.#closes(name);
		if (name === 'table') {
			if (k !== -1 && k >= ts) return k;
			const caption = this.#html_last('caption');
			// @why in a caption a </table> first closes the caption, then finds no table it can reach (test: test/open-elements-adoption.test.ts › a </table> in a <template>’s <caption> closes the caption (#2651))
			if (caption > ts && this.#table_mode() === 'caption') return caption;
			if (k === -1) return -1;
			this.#why = `</table> with <${names[ts]}> open inside it`;
			return -1;
		}
		if (k !== -1 && k > ts) return k;
		if (k === -1 && ts !== -1 && names[ts] === 'table') {
			if (name === 'tr') {
				const body = Math.max(
					this.#html_last('tbody'),
					this.#html_last('thead'),
					this.#html_last('tfoot')
				);
				const at = body > ts ? body : ts;
				if ((this.#flags[at] & E_VROW) === 0) return -1;
				this.#mark(at, 0, E_VROW);
				return at + 1 < h ? at + 1 : -1;
			}
			if (name === 'tbody' && (this.#flags[ts] & E_VBODY) !== 0) {
				this.#mark(ts, 0, E_VBODY | E_VROW);
				return ts + 1 < h ? ts + 1 : -1;
			}
			return -1;
		}
		if (k !== -1 && names[ts] === 'template')
			this.#why = `</${name}> with a <template> open inside it`;
		return -1;
	}

	#html_last(name: string): number {
		return last(this.#by_name.get(name));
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

	#implied_end(i: number, keep_optgroup: boolean): boolean {
		const name = this.#names[i];
		return (
			(this.#flags[i] & E_HTML) !== 0 &&
			IMPLIED_ENDS.has(name) &&
			!(keep_optgroup && name === 'optgroup')
		);
	}

	#implied(name: string, n: number): number {
		if (name === 'a' || name === 'nobr') return this.#adopt(name, this.#open(name), false);
		if (name === 'button') return this.#in_scope(this.#open(name), null);
		if (name === 'li') {
			const li = this.#open('li');
			if (li !== -1 && last(this.#wall) === li) return li;
		}
		if (name === 'dd' || name === 'dt') {
			const k = Math.max(this.#open('dd'), this.#open('dt'));
			if (k !== -1 && last(this.#wall) === k) return k;
		}
		if ((n & N_CLOSES_P) !== 0) {
			const p = this.#in_scope(this.#open('p'), this.#button);
			// @why a heading closes the heading that is the current node once the <p> it closes is gone, and an element taken out is no node of the browser's (test: test/open-elements-adoption.test.ts › a heading after a <p> it closes closes the heading the <p> was in (#2648))
			let under = p === -1 ? this.#flags.length : p;
			while (under > 0 && this.#names[under - 1] === '' && !this.#reopened_under(under)) under--;
			if (
				(n & N_HEADING) !== 0 &&
				under > 0 &&
				!this.#reopened_under(under) &&
				(this.#flags[under - 1] & E_HEADING) !== 0
			)
				return under - 1;
			if (p !== -1) return p;
		}
		if (name === 'option' || name === 'optgroup') {
			const top = this.#names.length - 1;
			if (top >= 0 && this.#reopened_at !== top + 1 && this.#names[top] === 'option') return top;
		}
		if (name === 'td' || name === 'th')
			return Math.max(
				this.#in_scope(this.#open('td'), null),
				this.#in_scope(this.#open('th'), null)
			);
		if (name === 'tr') return this.#in_scope(this.#open('tr'), null);
		return -1;
	}

	#adopt(name: string, k: number, end: boolean): number {
		if (k === -1) return -1;
		if (this.#markers > this.#levels[k]) {
			if (!end) return -1;
			// @why an element whose entry sits before the list's last marker is closed by its end tag as any other end tag closes, and its entry stays in the list (test: test/open-elements-adoption.test.ts › an end tag for a formatting element from before a marker that outlived its element closes it as any other end tag does, never past a block (#2649))
			return last(this.#special) > k ? -1 : k;
		}
		if (this.#in_scope(k, null) === -1) {
			if (name === 'a' && !end) this.#why = `<a> inside an <a> it cannot reach`;
			return -1;
		}
		const block = last(this.#special);
		if (block > k) {
			if (this.#adopts_alone(k)) this.#then = THEN_ADOPTED;
			else {
				this.#why = `<${end ? '/' : ''}${name}> closing <${name}> past <${this.#names[block]}>`;
				this.#then = THEN_TAKE_OUT;
			}
			return k;
		}
		this.#own = k;
		return k;
	}

	#adopted(k: number, then: number, tag: string): void {
		const name = this.#names[k];
		this.#take_out(k);
		if (then === THEN_ADOPTED && this.doubt === -1) {
			this.doubts++;
			this.doubt_why = `<${tag}> closing <${name}> past <${this.#names[last(this.#special)]}>`;
		}
	}

	#adopts_alone(k: number): boolean {
		if ((this.#flags[k] & E_MARKED) !== 0 || this.#phantoms.length !== 0) return false;
		const blocks = above(this.#special, k);
		if (blocks > ADOPTION_ROUNDS - 1) return false;
		const gone = this.#by_name.get('');
		return blocks + (gone === undefined ? 0 : above(gone, k)) === this.#names.length - 1 - k;
	}

	#html_end(name: string): number {
		this.#drop_plan();
		if (name === 'p') return this.#in_scope(this.#closes('p'), this.#button);
		if (name === 'br') {
			this.#reopen_cut();
			return -1;
		}
		if (name === 'body' || name === 'html') {
			const scope = last(this.#scope);
			const top = this.#names[this.#names.length - 1];
			const in_scope = scope === -1 || this.#names[scope] === 'html';
			if (in_scope && this.#names[1] === 'body') this.body_ended = true;
			if (in_scope && top !== undefined && top !== 'html' && top !== 'body' && top !== 'head')
				this.#after_body = true;
			return -1;
		}
		if (name === 'li') return this.#in_scope(this.#closes('li'), this.#list);
		if (name === 'dd' || name === 'dt') return this.#in_scope(this.#closes(name), null);
		if (name === 'template') return this.#closes('template');
		if (name === 'form') return this.#form_end();
		if (TABLE_ENDS.has(name)) return this.#table_end(name);
		const n = NAMES.get(name) ?? 0;
		if ((n & N_HEADING) !== 0) {
			const k = this.#aliased === 0 ? -1 : last(this.#alias.get(name));
			return this.#in_scope(Math.max(last(this.#heading), k), null);
		}
		if ((n & N_END_IN_SCOPE) !== 0) return this.#in_scope(this.#closes(name), null);
		const k = this.#closes(name);
		if (k === -1) return -1;
		if ((n & N_FORMATTING) !== 0) {
			if (last(this.#by_name.get('dialog')) > k)
				this.contest(`</${name}> with an open <dialog> inside, which some engines copy it around`);
			return this.#adopt(name, k, true);
		}
		if (k >= last(this.#special)) {
			if (last(this.#by_name.get('dialog')) > k)
				this.contest(`</${name}> that an open <dialog> keeps from closing in some engines`);
			return k;
		}
		if (this.#only_search_above(k))
			this.contest(`</${name}> that only an open <search> keeps from closing`);
		return -1;
	}

	#only_search_above(k: number): boolean {
		const special = this.#special;
		for (let i = special.length - 1; i >= 0 && special[i] > k; i--)
			if (this.#names[special[i]] !== 'search') return false;
		return true;
	}

	#form_end(): number {
		if (this.#open('template') !== -1) return this.#in_scope(this.#closes('form'), null);
		const pointer = this.#form;
		this.#form = false;
		const k = pointer ? this.#in_scope(this.#open('form'), null) : -1;
		if (k === -1)
			return this.#aliased === 0 ? -1 : this.#in_scope(last(this.#alias.get('form')), null);
		const h = this.#names.length;
		let top = h;
		while (top !== k + 1 && top !== this.#reopened_at && this.#implied_end(top - 1, false)) top--;
		if (top === k + 1 && this.#reopened_at !== top) {
			this.#own = k;
			return k;
		}
		if (top < h) this.#cut(top, -1);
		this.#take_out(k);
		return -1;
	}

	#take_out(k: number): void {
		this.taken_out = k;
		const f = this.#flags[k];
		const name = this.#names[k];
		drop(this.#names_of(f, this.#codes[k]).get(name)!, k);
		if ((f & E_SPECIAL) !== 0) drop(this.#special, k);
		if ((f & E_SCOPE) !== 0) drop(this.#scope, k);
		if ((f & E_BUTTON) !== 0) drop(this.#button, k);
		if ((f & E_LIST) !== 0) drop(this.#list, k);
		if ((f & E_HEADING) !== 0) drop(this.#heading, k);
		if ((f & E_WALL) !== 0) drop(this.#wall, k);
		if ((f & E_TABLE_SCOPE) !== 0) drop(this.#table_scope, k);
		this.#flags[k] = E_HTML;
		this.#names[k] = '';
		const gone = this.#by_name.get('');
		if (gone === undefined) this.#by_name.set('', [k]);
		else {
			let at = gone.length;
			while (at !== 0 && gone[at - 1] > k) at--;
			gone.splice(at, 0, k);
		}
	}

	#push(name: string, code: number, f: number, alias: string): void {
		const i = this.#names.length;
		this.#names.push(name);
		this.#flags.push(f);
		this.#codes.push(code);
		this.#aliases.push(alias);
		this.#levels[i] = this.#markers;
		if ((f & E_FORMATTING) !== 0) this.#seqs[i] = this.#seq++;
		const map = this.#names_of(f, code);
		const list = map.get(name);
		if (list === undefined) map.set(name, [i]);
		else list.push(i);
		if (alias !== '') {
			this.#aliased++;
			const a = this.#alias.get(alias);
			if (a === undefined) this.#alias.set(alias, [i]);
			else a.push(i);
		}
		if (name === 'form' && code === 0 && this.#open('template') === -1) this.#form = true;
		if (name === 'template' && code === 0) this.#template_modes.push('');
		if ((f & E_SPECIAL) !== 0) this.#special.push(i);
		if ((f & E_SCOPE) !== 0) this.#scope.push(i);
		if ((f & E_BUTTON) !== 0) this.#button.push(i);
		if ((f & E_LIST) !== 0) this.#list.push(i);
		if ((f & E_HEADING) !== 0) this.#heading.push(i);
		if ((f & E_HTML) !== 0) this.#html.push(i);
		if ((f & E_WALL) !== 0) this.#wall.push(i);
		if ((f & E_TABLE_SCOPE) !== 0) this.#table_scope.push(i);
		if ((f & E_MARKER) !== 0) this.#markers++;
	}

	#names_of(f: number, code: number): Map<string, number[]> {
		if ((f & E_CAMEL) !== 0) return this.#camel;
		return code === 0 ? this.#by_name : this.#foreign;
	}

	#cut(k: number, own: number): void {
		const names = this.#names;
		const flags = this.#flags;
		const aliases = this.#aliases;
		const seqs = this.#seqs;
		const element_levels = this.#levels;
		let added = 0;
		let clears = false;
		if (this.doubt >= k) this.doubt = -1;
		for (let j = names.length - 1; j >= k; j--) {
			const f = flags.pop()!;
			const name = names.pop()!;
			if ((f & E_MARKED) !== 0) this.#marked_open--;
			if (name === 'template' && (f & E_HTML) !== 0) this.#template_modes.pop();
			const code = this.#codes.pop()!;
			if ((f & E_MARKER) !== 0) {
				if (j === k || CELLS.has(name)) clears = true;
			} else if ((f & E_FORMATTING) !== 0 && j !== own) {
				if ((f & E_MARKED) !== 0)
					this.contest(
						`a <${name}> with a mark the browser may open again as a copy, mark and all`
					);
				this.#phantoms.push(name);
				this.#phantom_levels.push(element_levels[j]);
				this.#phantom_at.push(j + 0.5);
				this.#phantom_seq.push(seqs[j]);
				this.#phantom_names.set(name, (this.#phantom_names.get(name) ?? 0) + 1);
				added++;
			}
			if ((f & E_WALL) !== 0) this.#wall.pop();
			if ((f & E_TABLE_SCOPE) !== 0) this.#table_scope.pop();
			this.#names_of(f, code).get(name)!.pop();
			const alias = aliases.pop()!;
			if (alias !== '') {
				this.#aliased--;
				this.#alias.get(alias)!.pop();
			}
			if ((f & E_SPECIAL) !== 0) this.#special.pop();
			if ((f & E_SCOPE) !== 0) this.#scope.pop();
			if ((f & E_BUTTON) !== 0) this.#button.pop();
			if ((f & E_LIST) !== 0) this.#list.pop();
			if ((f & E_HEADING) !== 0) this.#heading.pop();
			if ((f & E_HTML) !== 0) this.#html.pop();
		}
		if (added !== 0 || clears || this.#reopened_at > k) this.#settle_cut(k);
		if (clears) this.#clear_to_marker();
	}

	// @why the steps that close a marker element's own way (its end tag, a </template>, closing a cell or a caption) clear the list of formatting elements back to its last marker once, however many marker elements they close; a marker element closed any other way leaves its marker (test: test/open-elements-adoption.test.ts › a </template> clears the list only back to its last marker, so an <a> before an inner <marquee> opens again after it (#2649))
	#clear_to_marker(): void {
		const levels = this.#phantom_levels;
		let keep = levels.length;
		while (keep !== 0 && levels[keep - 1] >= this.#markers) keep--;
		this.#drop_phantoms(keep);
		this.#markers--;
	}

	#reopened_under(i: number): boolean {
		return this.#reopened_at !== -1 && this.#phantom_at.includes(i);
	}

	#drop_phantoms(keep: number): void {
		const names = this.#phantoms;
		const counts = this.#phantom_names;
		for (let i = names.length - 1; i >= keep; i--) {
			const c = counts.get(names[i])! - 1;
			if (c === 0) counts.delete(names[i]);
			else counts.set(names[i], c);
		}
		names.length = keep;
		this.#phantom_levels.length = keep;
		this.#phantom_at.length = keep;
		this.#phantom_seq.length = keep;
	}

	// @why formatting elements a cut closes wait in the list in the order they entered it, not the order they closed in or where they stood (test: test/open-elements-adoption.test.ts › formatting elements a block closed open again in the order they were opened (#2650))
	#settle_cut(k: number): void {
		const levels = this.#phantom_levels;
		const at = this.#phantom_at;
		const seqs = this.#phantom_seq;
		const names = this.#phantoms;
		let i = at.length;
		while (i !== 0 && (at[i - 1] === -1 || at[i - 1] > k)) i--;
		for (let j = i + 1; j < at.length; j++) {
			const seq = seqs[j];
			const name = names[j];
			const level = levels[j];
			let m = j;
			while (m > i && seqs[m - 1] > seq) {
				seqs[m] = seqs[m - 1];
				names[m] = names[m - 1];
				levels[m] = levels[m - 1];
				m--;
			}
			seqs[m] = seq;
			names[m] = name;
			levels[m] = level;
		}
		for (let j = i; j < at.length; j++) at[j] = -1;
		let v = i;
		while (v !== 0 && at[v - 1] === -1) v--;
		this.#reopened_at = v === 0 ? -1 : at[v - 1];
	}
}

function html_flags(name: string, n: number): number {
	let f = E_HTML;
	if ((n & N_SPECIAL) !== 0) f |= E_SPECIAL;
	if ((n & N_SCOPE) !== 0) f |= E_SCOPE;
	if ((n & N_LIST) !== 0) f |= E_LIST;
	if ((n & N_HEADING) !== 0) f |= E_HEADING;
	if ((n & N_FORMATTING) !== 0) f |= E_FORMATTING;
	if ((n & N_SPECIAL) !== 0 && name !== 'address' && name !== 'div' && name !== 'p') f |= E_WALL;
	if (MARKERS.has(name)) f |= E_MARKER;
	if (name === 'html' || name === 'table' || name === 'template') f |= E_TABLE_SCOPE;
	if (name === 'button') f |= E_BUTTON;
	return f;
}

function foreign_flags(name: string, code: number, html_attrs: boolean): number {
	if (code === 2) {
		let f = SVG_CAMEL.has(name) ? E_CAMEL : 0;
		if (SVG_HTML_POINTS.has(name)) f |= E_HTML_POINT | E_SPECIAL | E_SCOPE | E_WALL;
		return f;
	}
	if (MATH_TEXT_POINTS.has(name)) return E_TEXT_POINT | E_SPECIAL | E_SCOPE | E_WALL;
	if (name === 'annotation-xml')
		return E_SPECIAL | E_SCOPE | E_WALL | (html_attrs ? E_HTML_POINT : 0);
	return 0;
}

// DIFFERENTIAL: the one tag walk (src/wire-markup.ts) every HTML scan of ogygia's stands on. Each
// entry point (`tags`, `next_tag`, `read_tag`, `text_of`, `value_at`, a tag's `attr`) must read what
// the browser's tokenizer reads: generated pages (comments of every form, raw-text elements whose
// text looks like tags, `>` and quotes inside values, any case, valueless and duplicate attributes)
// are read by parse5, and its answer is the truth.
import { expect, it } from 'vitest';
import {
	elements,
	fc,
	fuzz,
	html_arb,
	markup_tokens_of,
	parse_document,
	start_tags
} from '@ogygia/config/html-fuzz';
import {
	MarkupCursor,
	OpenElements,
	markup_tokens,
	next_tag,
	read_tag,
	tags,
	text_of,
	value_at
} from '../src/wire-markup.ts';

const NAMES = ['meta', 'link', 'script', 'ogygia-region', 'style', 'title', 'textarea'];

const PAGE = html_arb({
	tags: [...NAMES, 'div', 'template', 'noscript', 'xmp', 'p'],
	// (and names past ASCII, which the browser keeps as written: it lower-cases ASCII only, #1115.
	// `ı` upper-cases to an ASCII `I`, `ä` to `Ä`)
	attrs: [
		'name',
		'content',
		'rel',
		'href',
		'entry',
		'data-ogygia-runtime',
		'data-x',
		'data-äsrc',
		'ıd'
	],
	values: ['ogygia-router', 'stylesheet', '/a.css', './_app/x.js'],
	texts: [
		'<meta name="ogygia-router">',
		'<ogygia-region entry="/x.js">',
		'</script>',
		'<!--<script>'
	]
});

const view = (t: { start: number; end: number; attrs: Map<string, string> }) => ({
	start: t.start,
	end: t.end,
	attrs: t.attrs
});

it('tags() and next_tag() find exactly the start tags the browser reads, with their attributes as written', () => {
	fuzz(
		PAGE,
		(html) => {
			const truth = start_tags(html);
			for (const name of NAMES) {
				const want = truth.filter((t) => t.name === name).map(view);
				expect([...tags(html, name)].map(view), `tags ${name} in ${html}`).toEqual(want);
				const looped = [];
				for (let t = next_tag(html, name, 0); t !== null; t = next_tag(html, name, t.next))
					looped.push(view(t));
				expect(looped, `next_tag ${name} in ${html}`).toEqual(want);
			}
		},
		{ runs: 500 }
	);
});

it('read_tag, attr() and value_at read each tag the browser reads as it does', () => {
	fuzz(PAGE, (html) => {
		for (const truth of start_tags(html)) {
			const t = read_tag(html, truth.start, truth.start + 1 + truth.name.length);
			expect(t && view(t), html).toEqual(view(truth));
			for (const [name, value] of truth.attrs) {
				expect(t!.attr(name), `${name} in ${html}`).toBe(value);
				const at = value_at(html, t!, truth.name, name);
				if (at !== -1) expect(html.slice(at, at + value.length), html).toBe(value);
			}
			expect(t!.attr('absent-attr')).toBeUndefined();
		}
	});
});

it('text_of reads a raw-text element’s text as the browser does', () => {
	fuzz(PAGE, (html) => {
		// (script and style text is raw: the DOM's text is the source's; an element whose end tag
		// never comes has text to the end, where text_of answers null)
		const raw = elements(parse_document(html)).filter(
			(e) => (e.name === 'script' || e.name === 'style') && e.ns === 'html' && e.start_tag
		);
		for (const e of raw) {
			const t = read_tag(html, e.start_tag!.start, e.start_tag!.start + 1 + e.name.length)!;
			const text = text_of(html, t, e.name);
			if (text === null) expect(html.slice(e.start_tag!.end), html).toBe(e.text);
			else expect(text, html).toBe(e.text);
		}
	});
});

const KIND = { 1: 'start', 2: 'end', 3: 'comment' } as const;

const POINTS: ReadonlySet<string> = new Set([
	'foreignobject',
	'desc',
	'title',
	'mi',
	'mo',
	'mn',
	'ms',
	'mtext',
	'annotation-xml'
]);

// @why parse5 matches an end tag to an svg or math integration point of its name across HTML elements open inside it, where browsers ignore that end tag (test: ../rewrite/test/browser/html-oracle.test.ts › seeded inputs around svg and math integration points and formatting reopened after </p>: where the model is sure, it reads what this engine reads)
function parse5_misreads(html: string): boolean {
	let points: string[] = [];
	for (const at = new MarkupCursor(html); at.next();) {
		if (at.kind === 2 && at.space === false && points.includes(at.name)) return true;
		if (at.kind !== 1 && at.kind !== 2) continue;
		points = [];
		for (let i = 0; i < at.open.height; i++) {
			const name = at.open.name_at(i).toLowerCase();
			if (POINTS.has(name)) points.push(name);
		}
	}
	return false;
}

function cuts_like_the_browser(html: string): void {
	const mine: { kind: string; start: number; end: number }[] = [];
	let at = 0;
	markup_tokens(html, (kind, start, end) => {
		// (pieces in order, covering the HTML whole)
		expect(start, html).toBe(at);
		at = end;
		if (kind !== 0) mine.push({ kind: KIND[kind], start, end });
	});
	expect(at, html).toBe(html.length);
	expect(mine, html).toEqual(markup_tokens_of(html));
}

/** The walk reads `html` as the browser does, or says it may not (`contested`): it never misreads
 *  without saying so. Returns which. */
function same_or_contested(html: string): 'same' | 'contested' {
	const mine: { kind: string; start: number; end: number }[] = [];
	const at = new MarkupCursor(html);
	while (at.next())
		if (at.kind !== 0) mine.push({ kind: KIND[at.kind], start: at.start, end: at.end });
	if (at.contested) return 'contested';
	expect(mine, html).toEqual(markup_tokens_of(html));
	return 'same';
}

/** The review's forgeries: each read as the browser reads it, or said contested, and never with
 *  the host-looking tag in the style read as a tag. */
function no_forgery(html: string): void {
	const said = same_or_contested(html);
	if (said === 'same') return;
	const starts: string[] = [];
	for (const at = new MarkupCursor(html); at.next();)
		if (at.kind === 1 && !at.contested) starts.push(at.name);
	expect(starts, html).not.toContain('x-z');
}

it('markup_tokens cuts the document at exactly the tags and comments the browser reads', () => {
	fuzz(PAGE, cuts_like_the_browser, { runs: 500 });
});

it('a comment the document never closes runs to its end, as the browser reads it (#2407)', () => {
	for (const html of [
		'<script></script><!--<script></script>',
		'<script></script><!--</script >',
		'<p>a<!--b',
		'<p>a<!--b--',
		'<p>a<!--b--!',
		'<p>a<!b<i>',
		'<p>a<?x <i>',
		'<p>a</ x<i>',
		'<p>a</ x',
		'<!DOCTYPE html',
		'<p>a</',
		'<p>a<!',
		'<p>a<',
		'<svg><g><!--<style>'
	])
		cuts_like_the_browser(html);
});

it('a bogus comment, a processing instruction and a doctype each read as one comment piece; one the input ends inside is open and runs to the end', () => {
	const pieces = (html: string) => {
		const out: string[] = [];
		for (const at = new MarkupCursor(html); at.next();)
			out.push(`${at.kind}${at.unclosed ? ' open' : ''}:${html.slice(at.start, at.end)}`);
		return out;
	};
	expect(pieces('<!DOCTYPE html><p>')).toEqual(['3:<!DOCTYPE html>', '1:<p>']);
	expect(pieces('<?x y><p>')).toEqual(['3:<?x y>', '1:<p>']);
	expect(pieces('<!b><p>')).toEqual(['3:<!b>', '1:<p>']);
	expect(pieces('<p>a<!--b')).toEqual(['1:<p>', '0:a', '3 open:<!--b']);
	expect(pieces('<p>a<?x')).toEqual(['1:<p>', '0:a', '3 open:<?x']);
	expect(pieces('<p>a<!--b-->')).toEqual(['1:<p>', '0:a', '3:<!--b-->']);
});

it('inside svg or math, CDATA is text and style, title and script hold markup; HTML rules are back in foreignObject and mi, and after a tag that breaks out', () => {
	for (const html of [
		'<svg><![CDATA[ a > <x-z og-h="1" og-shadow="k"> ]]></svg>',
		'<svg><style><x-z og-h="5" og-shadow="k"></style></svg>',
		'<svg><title><b>t</b></title><script><i>s</i></script></svg>',
		'<math><mi><style><b></style></mi><mo><![CDATA[<b>]]></mo></math>',
		'<svg><foreignObject><style><b></style><![CDATA[<i>]]></foreignObject><style><u></style></svg>',
		'<svg><foreignObject></svg><style><b></style>',
		'<svg><foreignObject><div></svg><style><b></style></div></foreignObject><style><i></style>',
		'<svg><p><style><b></style>',
		'<svg><foreignObject><b></foreignObject><script><g></g></script></svg>',
		'<svg><g></p><style><b></style>',
		'<svg><foreignObject><div><svg><g></div><style><b></style>',
		'<svg><foreignObject><div><svg><title><svg><g></div><style><b></style>',
		'<svg><foreignObject><div></foreignObject><style><b></style>',
		'<svg><clipPath><foreignObject><p></clippath><style><b></style>',
		'<![CDATA[ a > <b> ]]>'
	])
		cuts_like_the_browser(html);
});

it('an end tag that closes an HTML element below svg or math closes them too, and one the browser ignores leaves them open', () => {
	for (const html of [
		'<div><svg></div><style><x-z og-h="0" og-shadow="k"></style>',
		'<x-a><svg></x-a><style><b></style>',
		'<div><svg></div><script>var s="<b>"</script>',
		'<x-a><math><mi></x-a><style><b></style>',
		'<svg></x-a><style><b></style></svg>',
		'<x-a><div><svg></x-a><style><b></style>',
		'<p><svg></p><style><b></style>',
		'<ul><li><svg></li><style><b></style>',
		'<b><svg></b><style><i></style>',
		'<h1><svg></h2><style><b></style>'
	])
		cuts_like_the_browser(html);
});

it('a formatting element the parser would reopen or adopt makes the walk contested where svg depends on it (review 4 H1)', () => {
	no_forgery('<p><b>x</p><svg></b><style><x-z og-h="0" og-shadow="k"></style>');
	no_forgery('<a href=1>x<div><svg></a><style><x-z og-h="0" og-shadow="k"></style>');
	for (const html of [
		'<p><b>x</p>y</b><svg><style><b></style>',
		'<p><b><i>x</p><div><svg></i><style><b></style>',
		'<b>1<p>2</b>3<svg></p><style><b></style>',
		'<a>1<x-a><div><svg></a><style><b></style>',
		'<b><b><b><b>x<p></b></b></b></b><svg></b><style><b></style>',
		'<b class=a><b class=b><b class=c><b class=d><p>x</p><svg></b></b></b></b><style><i></style>',
		'<nobr>1<nobr>2<svg></nobr><style><b></style>',
		'<a>1<a>2<svg></a><style><b></style>',
		'<table><td><b>x</td></table><svg></b><style><i></style>',
		'<b><svg></b><style><i></style><!--x'
	])
		same_or_contested(html);
	// (a formatting element closed by its own end tag, svg and all, is read exactly)
	expect(same_or_contested('<b><svg></b><style><i></style>')).toBe('same');
	expect(same_or_contested('<p><b>x</b></p><svg><style><i></style></svg>')).toBe('same');
});

it('a table part where the parser ignores it, or makes the parts around it, makes the walk contested where svg depends on it (review 4 H2)', () => {
	no_forgery('<div><td><svg></div><style><x-z og-h="0" og-shadow="k"></style>');
	no_forgery('<x-a><body><svg></x-a><style><x-z og-h="0" og-shadow="k"></style>');
	for (const html of [
		'<div><tr><svg></div><style><b></style>',
		'<div><caption><svg></div><style><b></style>',
		'<div><tbody><svg></div><style><b></style>',
		'<x-a><html><svg></x-a><style><b></style>',
		'<x-a><head><svg></x-a><style><b></style>',
		'<td><svg></td><style><b></style>',
		'<tr><td><svg></tr><style><b></style>',
		'<table><tr><td><svg></tbody><style><b></style>',
		'<table><td><svg></table><style><b></style>',
		'<table><caption><svg></caption><style><b></style>'
	])
		same_or_contested(html);
	// (a table written whole, svg in its cells, is read exactly)
	expect(
		same_or_contested(
			'<table><tbody><tr><td><svg><g></g></svg></td><td><svg></svg></td></tr></tbody></table><svg><style><i></style></svg>'
		)
	).toBe('same');
});

it('an li, dd or dt closes only up to a special element the way the browser walks down (review 4 H3)', () => {
	no_forgery('<li><section><li><svg></section><style><x-z og-h="0" og-shadow="k"></style>');
	no_forgery('<dd><article><dt><svg></article><style><x-z og-h="0" og-shadow="k"></style>');
	for (const html of [
		'<li><section><li><svg></section><style><x-z og-h="0" og-shadow="k"></style>',
		'<dd><article><dt><svg></article><style><x-z og-h="0"></style>',
		'<li><div><li><svg></div><style><b></style>',
		'<li><address><li><svg></address><style><b></style>',
		'<dt><p><dd><svg></p><style><b></style>',
		'<li><x-a><li><svg></x-a><style><b></style>'
	])
		cuts_like_the_browser(html);
});

it('an HTML end tag or start tag never matches an svg or math element of the same name (review 5 H1)', () => {
	for (const html of [
		'<svg><td><desc><x-a></td><style><x-z og-h="0" og-shadow="k"></style>',
		'<svg><tr><desc><x-a></tr><style><x-z og-h="0" og-shadow="k"></style>',
		'<svg><caption><title><x-a></caption><style><x-z og-h="0" og-shadow="k"></style>',
		'<svg><form><foreignObject><form></form><style><x-z og-h="0" og-shadow="k"></style>',
		'<math><td><mi><x-a></td><style><x-z og-h="0" og-shadow="k"></style>'
	])
		no_forgery(html);
});

it('a <table> where the parser is in a table closes that table, whatever was opened above it (review 5 H2)', () => {
	for (const html of [
		'<table><svg><foreignObject><table></table></foreignObject><style><x-z og-h="0" og-shadow="k"></style>',
		'<table><div><math><mi><table></table></mi><style><x-z og-h="0" og-shadow="k"></style>',
		'<table><tr><div><svg><foreignObject><table></table></foreignObject><style><x-z og-h="0" og-shadow="k"></style>',
		'<table><div><form><svg></form><style><x-z og-h="0" og-shadow="k"></style>'
	])
		no_forgery(html);
	// (a table in a cell is a table in the cell)
	expect(
		same_or_contested(
			'<table><tr><td><table></table><svg><style><i></style></svg></td></tr></table>'
		)
	).toBe('same');
});

it('a <font> with color, face or size breaks out of svg, and an annotation-xml of HTML holds HTML', () => {
	for (const html of [
		'<svg><font color=r><style><x-z og-h="0" og-shadow="k"></style></svg>',
		'<svg><font FACE="a"><style><b></style></svg>',
		'<svg><font><style><b></style></svg>',
		'<svg><font size><style><b></style></svg>',
		'<math><annotation-xml encoding="text/html"><title><x-z og-h="0" og-shadow="k"></title>',
		'<math><annotation-xml encoding="Application/XHTML+XML"><style><b></style>',
		'<math><annotation-xml encoding="text/xml"><title><b></title>',
		'<math><annotation-xml><title><b></title>'
	])
		cuts_like_the_browser(html);
});

it('a raw-text element read again at the start of the next chunk (its carry) leaves the svg it sits in as reading it once does', () => {
	const foreign = new OpenElements();
	for (const at = new MarkupCursor('<svg><foreignObject><script>x', foreign); at.next(););
	const next = '<script>x</script></foreignObject><style><b></style></svg>';
	const starts: string[] = [];
	for (const at = new MarkupCursor(next, foreign); at.next();)
		if (at.kind === 1) starts.push(next.slice(at.start, at.end));
	expect(starts).toEqual(['<script>', '<style>', '<b>']);
	expect(foreign.foreign_open).toBe(false);
});

it('a table part in a template whose first start tag was not one is dropped, and one in a template that opened with one is kept (review 11 H1)', () => {
	const ignored = (html: string, tag: string): boolean => {
		for (const at = new MarkupCursor(html); at.next();)
			if (at.kind === 1 && html.startsWith(tag, at.start)) return at.open.ignored;
		throw new Error(`no ${tag} in ${html}`);
	};
	expect(ignored('<template><x-y></x-y><tr og-h="2">A</tr></template>', '<tr')).toBe(true);
	expect(ignored('<template>A<div></div><td og-h="2">', '<td')).toBe(true);
	expect(ignored('<template><span></span><caption og-h="2">', '<caption')).toBe(true);
	expect(ignored('<template><style></style><tr og-h="2"><td>A', '<tr')).toBe(false);
	expect(ignored('<template><tr><td og-h="2">A', '<td')).toBe(false);
	expect(ignored('<template><tbody></tbody><tr og-h="2">', '<tr')).toBe(false);
	expect(ignored('<template><li><table>F<td og-h="2">H', '<table')).toBe(false);
	expect(ignored('<template><tr><td>A</td></tr><caption og-h="2">', '<caption')).toBe(true);
	expect(ignored('<template><col><tr og-h="2">', '<tr')).toBe(true);
	expect(ignored('<template><td>A</td><tr og-h="2">', '<tr')).toBe(true);
	expect(ignored('<template><caption></caption><table og-h="2">', '<table')).toBe(true);
	const contested = (html: string): string => {
		const open = new OpenElements();
		for (const at = new MarkupCursor(html, open); at.next(););
		return open.contested;
	};
	expect(
		contested('<template><tr><td>A</td></tr><tr og-h="2"><td og-h="3">B</td></tr></template>')
	).toBe('');
	expect(contested('<template><tbody><tr og-h="2"><td>A</td></tr></tbody></template>')).toBe('');
	expect(contested('<template><tr><td><tr og-h="2">')).not.toBe('');
	expect(contested('<i og-h="2">A<dialog>B</i>C</dialog>')).not.toBe('');
	expect(contested('<i og-h="2">A<dialog>B</dialog></i>C')).toBe('');
});

it('text or an element the browser moves before a table leaves the walk unsure; whitespace and table parts do not (review 11 H2)', () => {
	const unsure = (html: string): string => {
		const open = new OpenElements();
		for (const at = new MarkupCursor(html, open); at.next(););
		return open.unsure;
	};
	for (const html of [
		'<table> A </table>',
		'<table><span>A</span></table>',
		'<table><tr><td>X</td></tr><span>A</span></table>',
		'<table><tbody>A</tbody></table>',
		'<table><tr>A</tr></table>'
	])
		expect(unsure(html), html).not.toBe('');
	for (const html of [
		'<table> \t<tr><td>A</td></tr> </table>',
		'<table><caption>A</caption><colgroup><col></colgroup><tbody><tr><td>B</td></tr></tbody></table>',
		'<table><form></form><style>x</style><script>y</script><template>A</template></table>'
	])
		expect(unsure(html), html).toBe('');
});

it('text or an element in a <colgroup> closes it and is moved before the table, a hidden input stays in the table, and the doubt a moved table leaves ends when it closes (review 12)', () => {
	const read = (html: string) => {
		const open = new OpenElements();
		for (const at = new MarkupCursor(html, open); at.next(););
		return { unsure: open.unsure, doubt: open.doubt, height: open.height };
	};
	expect(read('<table><colgroup>Hello').unsure).not.toBe('');
	expect(read('<table><colgroup>Hello').height).toBe(1);
	expect(read('<table><colgroup><span>A').unsure).not.toBe('');
	expect(read('<table><colgroup> <col> ').unsure).toBe('');
	expect(read('<table><colgroup> <col> ').height).toBe(2);
	expect(read('<table><input type="hidden">').unsure).toBe('');
	expect(read('<table><input type=HIDDEN>').unsure).toBe('');
	expect(read('<table><input type="text">').unsure).not.toBe('');
	expect(read('<div><table>X').doubt).toBe(1);
	expect(read('<div><table>X</table>').doubt).toBe(-1);
	expect(read('<p><b>1</p><table><i>2</i></table>').doubt).toBe(-2);
});

it('a <template> whose first tag is a <col> drops every later tag but <col> and <template>, so the walk drops them too, and a dropped raw tag makes it unsure (sweep seed 19)', () => {
	const read = (html: string) => {
		const open = new OpenElements();
		for (const at = new MarkupCursor(html, open); at.next(););
		return { unsure: open.unsure, height: open.height };
	};
	expect(read('<template><col><x-card og-h="1">F').height).toBe(1);
	expect(read('<template>C<col>D</br>E<x-card og-h="1">F').height).toBe(1);
	expect(read('<template><col><svg><g>').height).toBe(1);
	expect(read('<template><col><template><x-card>').height).toBe(3);
	expect(read('<template><col><x-card>').unsure).toBe('');
	expect(read('<template><col><style>').unsure).not.toBe('');
	expect(read('<template><x-y></x-y><col><x-card>').height).toBe(2);
});

it('the walk keeps a form it saw after the form element closed, and lets it go at </form>, as the parser keeps its form pointer', () => {
	const kept = (html: string): boolean => {
		const open = new OpenElements();
		for (const at = new MarkupCursor(html, open); at.next(););
		return open.form;
	};
	expect(kept('<div>a</div>')).toBe(false);
	expect(kept('<form><div>a')).toBe(true);
	expect(kept('<div><form></div>b')).toBe(true);
	expect(kept('<form>a</form>b')).toBe(false);
	expect(kept('<template><form>a')).toBe(false);
});

/** Pages with svg and math in them, each closed by its own end tag: HTML raw-text elements whose
 *  text looks like tags, foreign style, title and script holding markup, CDATA, integration points
 *  and the HTML tags that break out of foreign content. */
const FOREIGN = fc.letrec<{ html: string; foreign: string }>((tie) => {
	const kids = (of: 'html' | 'foreign') =>
		fc.array(tie(of), { maxLength: 3 }).map((k) => k.join(''));
	// (a CDATA's markup is closed: where HTML rules read it, it is a comment up to the first `>` and
	// what follows is markup, and an element left open there is the left-out end tag family)
	const cdata = '<![CDATA[ a > <b></b> ]]>';
	const looks = fc.constantFrom('<b>x</b>', cdata, '</svg>', 'a &lt; b');
	return {
		html: fc.oneof(
			{ maxDepth: 4 },
			fc.constantFrom('t', '<br>', cdata),
			fc
				.tuple(fc.constantFrom('style', 'title', 'textarea', 'script'), looks)
				.map(([n, text]) => `<${n}>${text}</${n}>`),
			fc
				.tuple(fc.constantFrom('div', 'b', 'span'), kids('html'))
				.map(([n, k]) => `<${n}>${k}</${n}>`),
			fc
				.tuple(fc.constantFrom('svg', 'math', 'SVG'), kids('foreign'))
				.map(([n, k]) => `<${n}>${k}</${n.toLowerCase()}>`)
		),
		foreign: fc.oneof(
			{ maxDepth: 4 },
			fc.constantFrom('t', '<path/>', '<g/>', cdata, '<p>x</p>', '<br>', '<font size=1>x</font>'),
			fc
				.tuple(
					fc.constantFrom(
						'g',
						'style',
						'title',
						'script',
						'textarea',
						'mo',
						'font',
						'annotation-xml',
						'td',
						'tr',
						'caption',
						'form'
					),
					kids('foreign')
				)
				.map(([n, k]) => `<${n}>${k}</${n}>`),
			fc
				.tuple(
					fc.constantFrom(
						'foreignObject',
						'desc',
						'mi',
						'mtext',
						'annotation-xml encoding="text/html"',
						'annotation-xml encoding=application/xhtml+xml'
					),
					kids('html')
				)
				.map(([n, k]) => `<${n}>${k}</${n.split(' ')[0]}>`)
		)
	};
}).html;

it('markup_tokens cuts svg and math, their integration points and CDATA where the browser does', () => {
	fuzz(
		FOREIGN.filter((html) => !parse5_misreads(html)),
		cuts_like_the_browser,
		{ runs: 500 }
	);
});

/** Tags around svg and math in any order, with end tags missing and end tags that close nothing:
 *  the closes the browser makes and the ones it ignores, then markup a wrong close would misread
 *  (a style, a script, CDATA). */
const SPECIAL = [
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
	'center',
	'dd',
	'details',
	'dialog',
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
	'h1',
	'h2',
	'h6',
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
	'search',
	'section',
	'source',
	'summary',
	'template',
	'textarea',
	'title',
	'track',
	'ul',
	'wbr',
	'xmp'
];
const FORMATTING = [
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
];
const TABLE = ['caption', 'col', 'colgroup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr'];
// @why parse5 still reads <select> by the old select rules, where browsers read `<select><style>` as a style's raw text, as the model does (test: browser/markup-engines.test.ts › a style in a select is raw text in every engine)
const WIDE = [...SPECIAL, ...FORMATTING, ...TABLE].flatMap((n) => [`<${n}>`, `</${n}>`]);

const FOREIGN_STRAY = fc
	.array(
		fc.constantFrom(
			...WIDE,
			'<x-a>',
			'</x-a>',
			'<svg>',
			'</svg>',
			'<math>',
			'</math>',
			'<g>',
			'</g>',
			'<foreignObject>',
			'</foreignObject>',
			'<mi>',
			'</mi>',
			'<font color=r>',
			'<font>',
			'</font>',
			'<annotation-xml encoding="text/html">',
			'<annotation-xml>',
			'</annotation-xml>',
			'<table>',
			'</table>',
			'<h1>',
			'</h2>',
			'</br>',
			'<style><b></style>',
			'<script>"<i>"</script>',
			'<![CDATA[<u>]]>',
			't'
		),
		{ maxLength: 14 }
	)
	.map((pieces) => pieces.join(''));

it('markup_tokens follows the browser through stray and missing end tags around svg and math, or says it is contested', () => {
	let contested = 0;
	fuzz(
		FOREIGN_STRAY.filter((html) => !parse5_misreads(html)),
		(html) => {
			if (same_or_contested(html) === 'contested') contested++;
		},
		{ runs: 1000 }
	);
	// (most stray markup is still read exactly: contested is the rare way out, not the answer)
	expect(contested).toBeLessThan(500);
});

it('a CDATA at an integration point with a < before its end makes the walk contested (review 4 M1)', () => {
	for (const html of [
		'<svg><foreignObject><![CDATA[ a > <x-z og-h="0" og-shadow="k"> ]]>',
		'<math><mi><![CDATA[ > <x-z og-h="0" og-shadow="k"> ]]></mi></math>',
		'<svg><desc><![CDATA[ <x-z og-h="0"> ]]></desc></svg>'
	])
		expect(same_or_contested(html), html).toBe('contested');
	expect(
		same_or_contested('<svg><foreignObject><![CDATA[ a ]]><b>x</b></foreignObject></svg>')
	).toBe('same');
});

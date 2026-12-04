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
		'<!DOCTYPE html',
		'<p>a</',
		'<p>a<!',
		'<p>a<',
		'<svg><g><!--<style>'
	])
		cuts_like_the_browser(html);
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
		'<svg><title><b></title><script><g></g></script></svg>',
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
						'annotation-xml'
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
	fuzz(FOREIGN, cuts_like_the_browser, { runs: 500 });
});

/** Tags around svg and math in any order, with end tags missing and end tags that close nothing:
 *  the closes the browser makes and the ones it ignores, then markup a wrong close would misread
 *  (a style, a script, CDATA). */
const FOREIGN_STRAY = fc
	.array(
		fc.constantFrom(
			'<div>',
			'</div>',
			'<p>',
			'</p>',
			'<li>',
			'</li>',
			'<b>',
			'</b>',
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

it('markup_tokens follows the browser through stray and missing end tags around svg and math', () => {
	fuzz(FOREIGN_STRAY, cuts_like_the_browser, { runs: 500 });
});

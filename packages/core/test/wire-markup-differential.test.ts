// DIFFERENTIAL: the one tag walk (src/wire-markup.ts) every HTML scan of ogygia's stands on. Each
// entry point (`tags`, `next_tag`, `read_tag`, `text_of`, `value_at`, a tag's `attr`) must read what
// the browser's tokenizer reads: generated pages (comments of every form, raw-text elements whose
// text looks like tags, `>` and quotes inside values, any case, valueless and duplicate attributes)
// are read by parse5, and its answer is the truth.
import { expect, it } from 'vitest';
import {
	elements,
	fuzz,
	html_arb,
	markup_tokens_of,
	parse_document,
	start_tags
} from '@ogygia/config/html-fuzz';
import { markup_tokens, next_tag, read_tag, tags, text_of, value_at } from '../src/wire-markup.ts';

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
	const truth = markup_tokens_of(html);
	// (where the HTML ends inside a comment or doctype the browser still makes one; the walk
	// leaves that tail as text)
	const last = truth.at(-1);
	if (last && last.end === html.length && last.kind === 'comment' && mine.length < truth.length)
		truth.pop();
	expect(mine, html).toEqual(truth);
}

it('markup_tokens cuts the document at exactly the tags and comments the browser reads', () => {
	fuzz(PAGE, cuts_like_the_browser, { runs: 500 });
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
		'<svg><g></p><style><b></style>',
		'<![CDATA[ a > <b> ]]>'
	])
		cuts_like_the_browser(html);
});

const FOREIGN = html_arb({
	tags: [
		'svg',
		'math',
		'foreignObject',
		'mi',
		'g',
		'style',
		'title',
		'script',
		'textarea',
		'div',
		'p',
		'b'
	],
	attrs: ['name', 'data-x'],
	values: ['a'],
	texts: ['<![CDATA[ a > <b> ]]>', '<meta name="x">', '</svg>', '</foreignObject>']
});

it('markup_tokens cuts svg and math, their integration points and CDATA where the browser does', () => {
	fuzz(FOREIGN, cuts_like_the_browser, { runs: 500 });
});

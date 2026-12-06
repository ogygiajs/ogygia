// DIFFERENTIAL: the noscript scan the runtime runs before each inert parse (runtime/noscript-text.ts
// `raw_tags`, #2523) is its own small walk, kept out of the tag walk to spare the boot 2 kB. Reading
// every tag as HTML, it must find exactly the `<noscript>` start tags the browser's tokenizer reads
// with scripting on (parse5's answer is the truth), and end each one's text where the tag walk ends
// it. Which of them the tree builder makes HTML, the parse itself says (noscript-spans-engines).
import { expect, it } from 'vitest';
import { fuzz, html_arb, start_tags } from '@ogygia/config/html-fuzz';
import { tags } from '../src/wire-markup.ts';
import { raw_tags } from '../src/runtime/noscript-text.ts';

const PAGE = html_arb({
	tags: [
		'noscript',
		'script',
		'style',
		'title',
		'textarea',
		'xmp',
		'iframe',
		'template',
		'div',
		'p',
		'img'
	],
	attrs: ['class', 'title', 'src', 'data-x'],
	values: ['<noscript>', '</noscript>', '"', "'", '>', 'a b'],
	texts: [
		'<noscript>',
		'</noscript>',
		'</NOSCRIPT >',
		'<!-- <noscript> -->',
		'<!--->',
		'--!>',
		'</script>',
		'<!--<script>',
		'<img src=x>',
		'a &amp; b'
	]
});

const noscripts = (tags: number[]) => {
	const out: number[][] = [];
	for (let k = 0; k < tags.length; k += 6) if (tags[k + 5] === 1) out.push(tags.slice(k, k + 6));
	return out;
};

it('raw_tags finds the <noscript> tags the browser reads, and ends their text where the tag walk does', () => {
	fuzz(
		PAGE,
		(html) => {
			const found = noscripts(raw_tags(html));
			const truth = start_tags(html).filter((t) => t.name === 'noscript');
			expect(
				found.map(([start, , end]) => [start, end]),
				`starts in ${html}`
			).toEqual(truth.map((t) => [t.start, t.end]));
			const walk = [...tags(html, 'noscript')];
			expect(
				found.map(([, , , text_end]) => text_end),
				`text ends in ${html}`
			).toEqual(walk.map((t) => t.next));
		},
		{ runs: 1000 }
	);
});

it('raw_tags reads the corners as the browser does', () => {
	const at = (html: string) => noscripts(raw_tags(html)).map(([, , e, t]) => html.slice(e, t));
	expect(at('<noscript>a</noscript><NOSCRIPT x=">">b</noscript >')).toEqual(['a', 'b']);
	expect(at('<!-- <noscript>c</noscript> --><noscript>d')).toEqual(['d']);
	expect(at('<p title="<noscript>x</noscript>"><script><noscript>s</noscript></script>')).toEqual(
		[]
	);
	expect(at('<!--><noscript>e</noscript><!--->-<noscript>f</noscript>')).toEqual(['e', 'f']);
});

it('raw_tags reads every tag as HTML, but a tag it is told the parse reads as markup', () => {
	const at = (html: string, markup: number[] = [], foreign: number[] = []) =>
		noscripts(raw_tags(html, { markup: new Set(markup), raw: new Set(), foreign })).map(
			([, , e, t]) => (t === -1 ? null : html.slice(e, t))
		);
	expect(at('<svg><noscript><circle r="1"></circle></noscript></svg>')).toEqual([
		'<circle r="1"></circle>'
	]);
	expect(at('<svg><noscript><noscript>a</noscript></noscript></svg>', [5])).toEqual([null, 'a']);
	expect(at('<svg><style><noscript>s</noscript></style></svg>', [5])).toEqual(['s']);
	expect(at('<svg><![CDATA[a>b<noscript>c]]></svg>')).toEqual(['c]]></svg>']);
	expect(at('<p><noscript x="y')).toEqual([]);
	const deep = '<svg><noscript><svg><noscript>a<foreignObject><noscript>b</noscript>';
	expect(at(deep, [5], [15, deep.length, 1])).toEqual([null, null, 'b']);
	expect(at('<svg><noscript><foreignObject/><noscript>c</noscript>', [5], [15, 52, 1])).toEqual([
		null,
		null
	]);
});

it('raw_tags finds the first <body> tag outside a <template>', () => {
	const body = (html: string): number[] => {
		const out: number[] = [];
		raw_tags(html, undefined, out);
		return out;
	};
	expect(body('<head><template><body></template></head><body>')).toEqual([40]);
	expect(body('<head><template><p><body></template><body>')).toEqual([36]);
	expect(body('<script><body></script><body>')).toEqual([23]);
});

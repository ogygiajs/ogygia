// DIFFERENTIAL: the noscript scan the runtime runs before each inert parse (runtime/html-sink.ts
// `noscript_spans`, #2523) is its own small walk, kept out of the tag walk to spare the boot 2 kB.
// It must find exactly the `<noscript>` start tags the browser's tokenizer reads with scripting on
// (parse5's answer is the truth), and end each one's text where the tag walk ends it.
import { expect, it } from 'vitest';
import {
	elements,
	fuzz,
	html_arb,
	parse_document,
	parse_in,
	start_tags
} from '@ogygia/config/html-fuzz';
import { tags } from '../src/wire-markup.ts';
import { noscript_spans } from '../src/runtime/html-sink.ts';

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

const quads = (spans: number[]) => {
	const out: number[][] = [];
	for (let k = 0; k < spans.length; k += 4) out.push(spans.slice(k, k + 4));
	return out;
};

it('noscript_spans finds the <noscript> tags the browser reads, and ends their text where the tag walk does', () => {
	fuzz(
		PAGE,
		(html) => {
			const found = quads(noscript_spans(html));
			const truth = start_tags(html).filter((t) => t.name === 'noscript');
			expect(
				found.map(([start, end]) => [start, end]),
				`starts in ${html}`
			).toEqual(truth.map((t) => [t.start, t.end]));
			const walk = [...tags(html, 'noscript')];
			expect(
				found.map(([, , text_end]) => text_end),
				`text ends in ${html}`
			).toEqual(walk.map((t) => t.next));
		},
		{ runs: 1000 }
	);
});

it('noscript_spans reads the corners as the browser does', () => {
	const at = (html: string) => quads(noscript_spans(html)).map(([, e, t]) => html.slice(e, t));
	expect(at('<noscript>a</noscript><NOSCRIPT x=">">b</noscript >')).toEqual(['a', 'b']);
	expect(at('<!-- <noscript>c</noscript> --><noscript>d')).toEqual(['d']);
	expect(at('<p title="<noscript>x</noscript>"><script><noscript>s</noscript></script>')).toEqual(
		[]
	);
	expect(at('<!--><noscript>e</noscript><!--->-<noscript>f</noscript>')).toEqual(['e', 'f']);
});

const FOREIGN = html_arb({
	tags: [
		'svg',
		'math',
		'noscript',
		'title',
		'desc',
		'foreignObject',
		'g',
		'circle',
		'mi',
		'mtext',
		'mglyph',
		'annotation-xml',
		'style',
		'script',
		'textarea',
		'template',
		'b',
		'p',
		'div',
		'br',
		'font',
		'table',
		'span'
	],
	attrs: ['encoding', 'color', 'class'],
	values: ['text/html', 'application/xhtml+xml', 'red', '<noscript>'],
	texts: [
		'<noscript>',
		'</noscript>',
		'<svg>',
		'</svg>',
		'<math>',
		'</math>',
		'<svg/>',
		'<![CDATA[<noscript>]]>',
		'<![CDATA[ a ]]>',
		'</p>',
		'</br>',
		'</title>',
		'<circle/>',
		'<!-- <noscript> -->'
	]
});

const RAW_END = /<\/noscript[\t\n\f\r />]/gi;

/** Each <noscript> parse5 builds as an HTML element (its text is raw with scripting on), by where
 *  its start tag is: [start, end, text end]. */
function truth(html: string, root: Parameters<typeof elements>[0]): number[][] {
	return elements(root)
		.filter((e) => e.name === 'noscript' && e.ns === 'html' && e.start_tag)
		.map((e) => {
			const { start, end } = e.start_tag!;
			RAW_END.lastIndex = end;
			const close = RAW_END.exec(html);
			return [start, end, close ? close.index : html.length];
		})
		.sort((a, b) => a[0] - b[0]);
}

it('noscript_spans finds only the <noscript> tags the browser builds as HTML, inside and outside svg and math, in a page and in a template (#2523)', () => {
	fuzz(
		FOREIGN,
		(html) => {
			const found = quads(noscript_spans(html)).map(([start, end, text_end]) => [
				start,
				end,
				text_end
			]);
			expect(found, `page ${html}`).toEqual(truth(html, parse_document(html)));
			expect(found, `region ${html}`).toEqual(truth(html, parse_in(html, 'template')));
		},
		{ runs: 2000 }
	);
});

it('noscript_spans reads svg and math as the browser does', () => {
	const at = (html: string) => quads(noscript_spans(html)).map(([, e, t]) => html.slice(e, t));
	expect(at('<svg><noscript><circle r="1"></circle></noscript></svg>')).toEqual([]);
	expect(at('<math><noscript><mi>x</mi></noscript></math><noscript>a</noscript>')).toEqual(['a']);
	expect(at('<svg><title><noscript><b>x</b></noscript></title></svg>')).toEqual(['<b>x</b>']);
	expect(at('<svg><foreignObject><noscript>f</noscript></foreignObject></svg>')).toEqual(['f']);
	expect(at('<math><mi><noscript>m</noscript></mi></math>')).toEqual(['m']);
	expect(
		at('<math><annotation-xml encoding="text/html"><noscript>h</noscript></annotation-xml></math>')
	).toEqual(['h']);
	expect(at('<svg><p><noscript>out</noscript>')).toEqual(['out']);
	expect(at('<svg/><noscript>after</noscript>')).toEqual(['after']);
	expect(at('<svg><style><noscript></style></svg><noscript>n</noscript>')).toEqual(['n']);
	expect(at('<svg><![CDATA[<noscript>]]></svg><noscript>c</noscript>')).toEqual(['c']);
});

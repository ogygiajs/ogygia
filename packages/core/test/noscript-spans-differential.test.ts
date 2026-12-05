// DIFFERENTIAL: the noscript scan the runtime runs before each inert parse (runtime/html-sink.ts
// `noscript_spans`, #2523) is its own small walk, kept out of the tag walk to spare the boot 2 kB.
// It must find exactly the `<noscript>` start tags the browser's tokenizer reads with scripting on
// (parse5's answer is the truth), and end each one's text where the tag walk ends it.
import { expect, it } from 'vitest';
import { fuzz, html_arb, start_tags } from '@ogygia/config/html-fuzz';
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

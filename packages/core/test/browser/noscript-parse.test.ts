// A `<noscript>` the runtime parses (a next page, a fetched region) reads as a full load reads it
// with scripts on: its content is text, exactly as written, wherever it sits, and the elements
// around it stay where a full load puts them (#2523).
import { afterEach, expect, test } from 'vitest';
import {
	parse_page_document,
	parse_region_html,
	vouch_page_html
} from '../../src/runtime/html-sink.ts';

const parse = (html: string): Document => parse_page_document(vouch_page_html(html));
const region = (html: string): DocumentFragment => parse_region_html(vouch_page_html(html));

afterEach(() => {
	for (const f of document.querySelectorAll('iframe')) f.remove();
});

async function full_load(html: string): Promise<Document> {
	const frame = document.createElement('iframe');
	const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
	frame.srcdoc = html;
	document.body.append(frame);
	await loaded;
	return frame.contentDocument!;
}

const texts = (root: ParentNode): string[] =>
	[...root.querySelectorAll('noscript')].map((n) => n.textContent ?? '');

test('a head <noscript> holding an element leaves the head as a full load does', async () => {
	const html =
		'<!doctype html><html><head><noscript><img src="data:,px"></noscript><meta name="after"><link rel="stylesheet" href="data:text/css,"></head><body><p>b</p></body></html>';
	const doc = parse(html);
	const real = await full_load(html);
	expect([...doc.head.children].map((e) => e.localName)).toEqual(
		[...real.head.children].map((e) => e.localName)
	);
	expect(doc.head.querySelector('meta[name="after"]')).not.toBeNull();
	expect(doc.body.querySelector('img, meta, link')).toBeNull();
	expect(texts(doc.head)).toEqual(texts(real.head));
});

test('a <noscript> reads exactly the text a full load reads: references, attributes and nesting as written', async () => {
	const html =
		'<!doctype html><html><head></head><body><noscript>a &amp; b <img src=x> <div><noscript>in</noscript></div> <p><div>c</div></noscript><p>after</p></body></html>';
	const doc = parse(html);
	const real = await full_load(html);
	expect(texts(doc.body)).toEqual(texts(real.body));
	expect([...doc.body.children].map((e) => e.localName)).toEqual(
		[...real.body.children].map((e) => e.localName)
	);
});

test('a <noscript> in a declarative shadow root is text, so its style never applies', () => {
	const frag = region(
		'<x-h><template shadowrootmode="open"><noscript><style>:host{--s:1}</style></noscript><b>in</b></template></x-h>'
	);
	const root = frag.querySelector('x-h')!.shadowRoot!;
	expect(root.querySelector('style')).toBeNull();
	expect(texts(root)).toEqual(['<style>:host{--s:1}</style>']);
	const page = parse(
		'<!doctype html><html><head></head><body><x-h><template shadowrootmode="open"><noscript><style>:host{--s:1}</style></noscript></template></x-h></body></html>'
	);
	expect(page.querySelector('x-h')!.shadowRoot!.querySelector('style')).toBeNull();
});

test('a <noscript> in a <template> is text, as a full load parses it', () => {
	const frag = region('<template><noscript><style>b{--t:1}</style></noscript></template>');
	const content = frag.querySelector('template')!.content;
	expect(content.querySelector('style')).toBeNull();
	expect(texts(content)).toEqual(['<style>b{--t:1}</style>']);
});

test('noscript text inside a comment, an attribute or a script is left as written', () => {
	const frag = region(
		'<!-- <noscript><b>c</b></noscript> --><p title="<noscript>x</noscript>">t</p><script type="text/plain"><noscript><i>s</i></noscript></script>'
	);
	expect(frag.firstChild!.textContent).toBe(' <noscript><b>c</b></noscript> ');
	expect(frag.querySelector('p')!.title).toBe('<noscript>x</noscript>');
	expect(frag.querySelector('script')!.textContent).toBe('<noscript><i>s</i></noscript>');
	expect(frag.querySelector('noscript')).toBeNull();
});

test('a <noscript> keeps its own attributes, and gains none', () => {
	const frag = region('<noscript class="n" data-x="1"><b>x</b></noscript>');
	const ns = frag.querySelector('noscript')!;
	expect([...ns.attributes].map((a) => `${a.name}=${a.value}`)).toEqual(['class=n', 'data-x=1']);
	expect(ns.textContent).toBe('<b>x</b>');
});

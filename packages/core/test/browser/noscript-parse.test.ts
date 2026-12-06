// A `<noscript>` the runtime parses (a next page, a fetched region) reads as a full load reads it
// with scripts on: its content is text, exactly as written, wherever it sits, and the elements
// around it stay where a full load puts them (#2523).
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { write_noscript_text } from '../../src/runtime/noscript-text.ts';
import {
	noscript_ready,
	parse_page_document,
	parse_region_html,
	vouch_page_html
} from '../../src/runtime/html-sink.ts';

const parse = (html: string): Document => parse_page_document(vouch_page_html(html));
const region = (html: string): DocumentFragment => parse_region_html(vouch_page_html(html));

beforeAll(async () => {
	await noscript_ready('<noscript>');
});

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

const SVG = 'http://www.w3.org/2000/svg';
const MATH = 'http://www.w3.org/1998/Math/MathML';

/** each noscript's namespace, its element children's names, and its text, in tree order */
const noscripts = (root: ParentNode) =>
	[...root.querySelectorAll('noscript')].map((n) => ({
		ns: n.namespaceURI,
		children: [...n.children].map((c) => `${c.namespaceURI === SVG ? 'svg:' : ''}${c.localName}`),
		text: n.textContent
	}));

test('a <noscript> inside <svg> or <math> is an element of that markup holding its children, in a page and a region, as a full load reads it', async () => {
	const body =
		'<svg><noscript><circle r="1"></circle></noscript></svg><math><noscript><mi>x</mi></noscript></math>';
	const expected = [
		{ ns: SVG, children: ['svg:circle'], text: '' },
		{ ns: MATH, children: ['mi'], text: 'x' }
	];
	const html = `<!doctype html><html><head></head><body>${body}</body></html>`;
	expect(noscripts((await full_load(html)).body)).toEqual(expected);
	expect(noscripts(parse(html).body)).toEqual(expected);
	expect(noscripts(region(body))).toEqual(expected);
});

test('a <noscript> where svg holds HTML (its <title>) is text, as a full load reads it', async () => {
	const body = '<svg><title><noscript><b>x</b></noscript></title></svg><p>after</p>';
	const html = `<!doctype html><html><head></head><body>${body}</body></html>`;
	const loaded = noscripts((await full_load(html)).body);
	expect(loaded).toEqual([{ ns: 'http://www.w3.org/1999/xhtml', children: [], text: '<b>x</b>' }]);
	expect(noscripts(parse(html).body)).toEqual(loaded);
	expect(noscripts(region(body))).toEqual(loaded);
});

/** every element under `root` that `selector` matches, template content at any depth included */
function deep(root: ParentNode, selector: string): Element[] {
	const out = [...root.querySelectorAll(selector)];
	for (const t of root.querySelectorAll('template'))
		out.push(...deep((t as HTMLTemplateElement).content, selector));
	return out;
}

/** a closed root's markup, read back through its serialization (scripts off, so a noscript's text
 *  decodes as written) */
function closed_root_noscripts(host: Element): {
	texts: string[];
	marked: number;
	noembeds: number;
} {
	const markup = (host as Element & { getHTML(o: object): string }).getHTML({
		serializableShadowRoots: true
	});
	const doc = new DOMParser().parseFromString(`<div>${markup}</div>`, 'text/html');
	const content = doc.querySelector('template')!.content;
	return {
		texts: deep(content, 'noscript').map((n) => n.textContent ?? ''),
		marked: deep(content, '[data-ogygia-noscript-text]').length,
		noembeds: deep(content, 'noembed').length
	};
}

test('a <noscript> in a closed declarative shadow root is text as written, in a page and in a region', () => {
	const inner =
		'<div><template shadowrootmode="closed" shadowrootserializable><noscript><p>x</p></noscript></template></div>';
	const page = parse(`<!doctype html><html><head></head><body>${inner}</body></html>`);
	expect(page.querySelector('div')!.shadowRoot).toBeNull();
	expect(closed_root_noscripts(page.querySelector('div')!)).toEqual({
		texts: ['<p>x</p>'],
		marked: 0,
		noembeds: 0
	});
	expect(closed_root_noscripts(region(inner).querySelector('div')!)).toEqual({
		texts: ['<p>x</p>'],
		marked: 0,
		noembeds: 0
	});
});

test('the engine is asked once per document how it reads a <noscript> in a template, not once per parse', () => {
	const asked: string[] = [];
	const proto = Element.prototype as Element & {
		setHTMLUnsafe?: (h: string) => void;
	};
	const real_set = proto.setHTMLUnsafe;
	const real_inner = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')!;
	if (real_set)
		proto.setHTMLUnsafe = function (this: Element, h: string) {
			if (h === '<noscript>&lt;</noscript>') asked.push(h);
			real_set.call(this, h);
		};
	Object.defineProperty(Element.prototype, 'innerHTML', {
		...real_inner,
		set(this: Element, h: string) {
			if (h === '<noscript>&lt;</noscript>') asked.push(h);
			real_inner.set!.call(this, h);
		}
	});
	try {
		const markup =
			'<x-h><template shadowrootmode="open"><noscript><b>n</b></noscript></template></x-h>';
		for (let i = 0; i < 3; i++) region(markup);
		expect(asked.length).toBeLessThanOrEqual(1);
	} finally {
		if (real_set) proto.setHTMLUnsafe = real_set;
		Object.defineProperty(Element.prototype, 'innerHTML', real_inner);
	}
});

test.each([
	['<div><template></div><noscript><b>x</b></noscript></template></div>', '<b>x</b>'],
	['<span><template></span><noscript><b>x</b></noscript></template></span>', '<b>x</b>'],
	['<p><template></p><noscript><b>x</b></noscript></template></p>', '<b>x</b>']
])(
	'a <noscript> after an end tag a <template> keeps from crossing it is in the template, as text, in a page and a region: %s',
	(html, text) => {
		for (const root of [
			region(html),
			parse(`<!doctype html><html><head></head><body>${html}</body></html>`).body
		]) {
			const content = root.querySelector('template')!.content;
			expect(content.querySelector('b'), html).toBeNull();
			expect(texts(content), html).toEqual([text]);
			expect(root.querySelector('[data-ogygia-noscript-text]'), html).toBeNull();
			expect(content.querySelector('[data-ogygia-noscript-text]'), html).toBeNull();
		}
	}
);

test('a <noscript> after an end tag a shadow root template keeps from crossing it is text in the root, so its style never applies', () => {
	const html =
		'<x-h><div><template shadowrootmode="open"></div><noscript><style>p{color:red}</style></noscript></template></div></x-h>';
	for (const root of [
		region(html),
		parse(`<!doctype html><html><head></head><body>${html}</body></html>`).body
	]) {
		const shadow = root.querySelector('x-h div')!.shadowRoot!;
		expect(shadow.querySelector('style')).toBeNull();
		expect(texts(shadow)).toEqual(['<style>p{color:red}</style>']);
		expect(shadow.querySelector('[data-ogygia-noscript-text]')).toBeNull();
	}
});

test('a <noscript> the author gave a data-ogygia-noscript-text of their own keeps it, and reads its own text, in a page and a region', () => {
	const html = '<noscript data-ogygia-noscript-text="mine">x</noscript>';
	for (const root of [
		region(html),
		parse(`<!doctype html><html><head></head><body>${html}</body></html>`).body
	]) {
		const n = root.querySelector('noscript')!;
		expect(n.textContent).toBe('x');
		expect(n.getAttribute('data-ogygia-noscript-text')).toBe('mine');
	}
});

test('an answer cut off right after `</noscript` keeps those characters as the noscript’s text, as a full load does', async () => {
	const html = '<p>a</p><noscript>x</noscript';
	const real = await full_load(`<!doctype html><html><head></head><body>${html}`);
	expect(texts(region(html))).toEqual(texts(real.body));
	expect(texts(parse(`<!doctype html><html><head></head><body>${html}`).body)).toEqual(
		texts(real.body)
	);
});

const shapes = (root: ParentNode): string[] =>
	[...root.querySelectorAll('noscript')].map(
		(n) =>
			`${n.namespaceURI} [${[...n.children].map((c) => c.localName).join(',')}] ${n.textContent}`
	);

test.each(['<svg><foreignObject>', '<svg><foreignObject><div>', '<math><mi>'])(
	'a </template> in the head closes the template whatever is open in it, so a <noscript> after it is the head’s, as text, as a full load reads it: %s',
	async (inner) => {
		const html = `<!doctype html><html><head><template>${inner}</template><noscript><img src="data:,x"></noscript><meta name="after"></head><body><p>b</p></body></html>`;
		const doc = parse(html);
		const real = await full_load(html);
		expect(real.head.querySelector('meta[name="after"]')).not.toBeNull();
		expect(doc.head.querySelector('meta[name="after"]')).not.toBeNull();
		expect(doc.body.querySelector('img, meta')).toBeNull();
		expect(shapes(doc.head)).toEqual(shapes(real.head));
	}
);

test.each([
	'<div><object><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<div><marquee><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<div><table><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<span><div><svg></span><noscript><style>p{--a:1}</style></noscript>'
])(
	'an end tag that a scope edge or a special element keeps from closing leaves the svg open, so a <noscript> after it is the svg’s, as a full load reads it, in a page and a region: %s',
	async (html) => {
		const page = `<!doctype html><html><head></head><body>${html}</body></html>`;
		const real = await full_load(page);
		expect(shapes(parse(page).body)).toEqual(shapes(real.body));
		expect(shapes(region(html))).toEqual(shapes(real.body));
	}
);

function dump(n: Node): string {
	if (n.nodeType === 3) return JSON.stringify((n as Text).data);
	if (n.nodeType === 8) return '<!>';
	if (n.nodeType === 11) return [...n.childNodes].map(dump).join('');
	const e = n as Element;
	const ns = {
		'http://www.w3.org/2000/svg': 'svg:',
		'http://www.w3.org/1998/Math/MathML': 'm:'
	}[e.namespaceURI ?? ''];
	const attrs = [...e.attributes]
		.map((a) => `${a.name}=${JSON.stringify(a.value)}`)
		.sort()
		.join(',');
	const kids = [...e.childNodes].map(dump).join('');
	const content =
		e.localName === 'template' && 'content' in e
			? `#content(${dump(e.content as DocumentFragment)})`
			: '';
	const root = e.shadowRoot as (ShadowRoot & { clonable?: boolean; serializable?: boolean }) | null;
	const shadow = root
		? `#shadow[${root.mode},${root.clonable},${root.serializable},${root.delegatesFocus}](${dump(root)})`
		: '';
	return `<${ns ?? ''}${e.localName}${attrs ? ` ${attrs}` : ''}>${kids}${content}${shadow}</>`;
}

/** {@link shapes}, the noscripts in templates and shadow roots included. */
function all_shapes(root: ParentNode): string[] {
	const out = shapes(root);
	for (const el of root.querySelectorAll('*')) {
		if (el.localName === 'template' && 'content' in el)
			out.push(...all_shapes(el.content as DocumentFragment));
		if (el.shadowRoot) out.push(...all_shapes(el.shadowRoot));
	}
	return out;
}

const STYLED = '<noscript><style>p{--a:1}</style></noscript>';

test.each([
	`<form><svg></form>${STYLED}`,
	`<form><div><form></form><svg></form>${STYLED}`,
	`<li><ul><svg></li>${STYLED}`,
	`<li><ol><math></li>${STYLED}`,
	`<li><div><svg></svg><li><svg></div>${STYLED}`,
	`<dl><dd><div><svg></svg><dd><svg></div>${STYLED}`,
	`<button><div><svg></svg><button><svg></div>${STYLED}`,
	`<a><div><svg></svg><a><svg></div>${STYLED}`,
	`<nobr><svg></svg><nobr><svg></nobr>${STYLED}`,
	`<p><button></p><svg></button>${STYLED}`,
	`<h1><span><svg></h2>${STYLED}`,
	`<h1><svg></svg></h1><h2><span><svg></h1>${STYLED}`,
	`<table><tr><td><svg></tr>${STYLED}`,
	`<table><td><svg></table>${STYLED}`,
	`<table><tr><td><svg></table>${STYLED}`,
	`<table><td><object><svg></td>${STYLED}`,
	`<table><tr><td><object><svg></td>${STYLED}`,
	`<table><caption><svg></table>${STYLED}`,
	`<table><tbody><tr><td><svg></tbody>${STYLED}`,
	`<template><form><svg></form>${STYLED}</template>`,
	`<template><td><svg></tr>${STYLED}</template>`,
	`<svg><title>${STYLED}</title></svg>`,
	`<svg><style><foreignObject>${STYLED}</style></svg>`,
	`<svg><noscript><foreignObject>${STYLED}</foreignObject></noscript></svg>`,
	`<svg><![CDATA[ > <noscript> ]]></svg>${STYLED}`,
	`<select>${STYLED}</select>`,
	`<table>${STYLED}<tr><td>x</td></tr></table>`,
	'<p><b>x</p><noscript>y</noscript><p>z</p>',
	'<p><i>x</p><noscript><img src="data:,x"></noscript><p>z</p>',
	'<p><a href="/x">x</p><noscript>y</noscript>',
	'<template><p><b>x</p><noscript>y</noscript><p>z</p></template>'
])(
	'the tree builder decides where each <noscript> is HTML, so the parse builds the tree a full load builds, in a page and a region: %s',
	async (html) => {
		const page = `<!doctype html><html><head></head><body>${html}<p>end</p></body></html>`;
		const real = await full_load(page);
		expect(dump(parse(page).documentElement)).toBe(dump(real.documentElement));
		const body = await full_load(`<!doctype html><html><head></head><body>${html}</body></html>`);
		expect(all_shapes(region(html))).toEqual(all_shapes(body.body));
	}
);

test('a page whose <frameset> takes the body, a <noscript> with it, parses as a full load does', async () => {
	const page =
		'<!doctype html><html><head></head><noscript><p>x</p></noscript><frameset></frameset></html>';
	const real = await full_load(page);
	expect(dump(parse(page).documentElement)).toBe(dump(real.documentElement));
});

test.each([
	'<template><body></template><noscript>x<b>y</b></noscript><meta name="after">',
	'<template><p>t<body>u</template><noscript><link rel="stylesheet" href="data:text/css,"></noscript><title>t</title>'
])(
	'a <body> inside a head <template> leaves the head open, so a <noscript> after the template is the head’s, as a full load reads it: %s',
	async (head) => {
		const page = `<!doctype html><html><head>${head}</head><body><p>b</p></body></html>`;
		const real = await full_load(page);
		expect(dump(parse(page).documentElement)).toBe(dump(real.documentElement));
	}
);

/** How many parses the noscript scan runs to write `html` as a page. */
function parses(html: string): number {
	const doc = new DOMParser().parseFromString('', 'text/html');
	let n = 0;
	const write = (into: Element, markup: string): void => {
		n++;
		(into as Element & { setHTMLUnsafe(h: string): void }).setHTMLUnsafe(markup);
	};
	const inert = (into: Element, markup: string): void => {
		n++;
		into.innerHTML = markup;
	};
	write_noscript_text(doc.documentElement, doc.documentElement, html, write, inert);
	return n;
}

test.each([10, 100, 1000])(
	'svg and its <noscript>s nested %i deep take a few parses, not one per level',
	(depth) => {
		const page = (body: string): string =>
			`<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
		for (const body of [
			`<svg>${'<noscript><svg>'.repeat(depth)}`,
			`<svg>${'<noscript><svg>'.repeat(depth)}x${'</svg></noscript>'.repeat(depth)}</svg>`,
			'<svg><style><svg><noscript>'.repeat(depth),
			`<svg>${'<noscript><foreignObject><noscript>x</noscript></foreignObject>'.repeat(depth)}`
		])
			expect(parses(page(body)), body.slice(0, 60)).toBeLessThanOrEqual(3);
	}
);

test.each([
	'<x-h><template shadowrootmode="open"><p><b>x</p><noscript>y</noscript><p>z</p></template></x-h>',
	'<x-h><template shadowrootmode="open"><div><template><p><i>x</p><noscript><img src="data:,x"></noscript></template></div></template></x-h>',
	'<template><p><b>x</p><noscript>y</noscript><p>z</p></template><x-h><template shadowrootmode="open"><b>in</b></template></x-h>',
	'<x-a><template shadowrootmode="open"><x-h><template shadowrootmode="open"><p><b>x</p><noscript>y</noscript><p>z</p></template></x-h></template></x-a>',
	'<template><x-h><template shadowrootmode="open"><p><b>x</p><noscript>y</noscript><p>z</p></template></x-h></template>',
	'<x-h><template shadowrootmode="open" shadowrootclonable shadowrootserializable shadowrootdelegatesfocus><p><b>x</p><noscript a="1">y</noscript><p>z</p></template></x-h>'
])(
	'a <noscript> in an open declarative shadow root or a template beside one reopens no formatting a full load leaves closed, in a page and a region (#2545): %s',
	async (html) => {
		const page = `<!doctype html><html><head></head><body>${html}</body></html>`;
		const real = await full_load(page);
		expect(dump(parse(page).body)).toBe(dump(real.body));
		expect(dump(region(html))).toBe([...real.body.childNodes].map(dump).join(''));
	}
);

/** `page` written by the noscript scan with at most `passes` passes, and whether it settled. */
function scanned(page: string, passes: number): { doc: Document; settled: boolean } {
	const doc = new DOMParser().parseFromString('', 'text/html');
	const write = (into: Element, markup: string): void =>
		(into as Element & { setHTMLUnsafe(h: string): void }).setHTMLUnsafe(markup);
	const inert = (into: Element, markup: string): void => {
		into.innerHTML = markup;
	};
	const settled = write_noscript_text(
		doc.documentElement,
		doc.documentElement,
		page,
		write,
		inert,
		passes
	);
	return { doc, settled };
}

const KEPT = 'x<b>y</b><style>p{--a:1}</style>';

test.each([
	`<svg><noscript>${KEPT}</noscript></svg>`,
	`<math><annotation-xml><noscript>${KEPT}</noscript></annotation-xml></math>`,
	`<svg><noscript><svg><noscript>${KEPT}</noscript></svg></noscript></svg>`
])(
	'a scan stopped at its pass limit keeps the content of every <noscript> the parse put in svg or math, as a full load does, and says it did not settle: %s',
	async (body) => {
		const page = `<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
		const real = await full_load(page);
		const { doc, settled } = scanned(page, 1);
		expect(settled).toBe(false);
		expect(dump(doc.documentElement)).toBe(dump(real.documentElement));
	}
);

const annotated = (depth: number, open = '<annotation-xml>'): string =>
	`<math>${`${open}<noscript>`.repeat(depth)}${KEPT}${'</noscript></annotation-xml>'.repeat(depth)}</math>`;

test.each([
	['an annotation-xml with no encoding, 7 deep', annotated(7)],
	['an annotation-xml of text/xml, 8 deep', annotated(8, '<annotation-xml encoding="text/xml">')],
	['an annotation-xml of text/html, 8 deep', annotated(8, '<annotation-xml encoding="TEXT/HTML">')],
	['a malignmark in an mi, 6 deep', `<math>${'<mi><malignmark><noscript>'.repeat(6)}${KEPT}`],
	['an mglyph in an mtext, 8 deep', `<math>${'<mtext><mglyph><noscript>'.repeat(8)}${KEPT}`],
	[
		'an </mi> closing svg inside it, 8 deep',
		`<math>${'<noscript><mi><svg></mi><desc>'.repeat(8)}${KEPT}`
	]
])(
	'math that holds HTML only where the tree builder says reads as a full load reads it, in a few parses: %s',
	async (_, body) => {
		const page = `<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
		const real = await full_load(page);
		expect(dump(parse(page).documentElement)).toBe(dump(real.documentElement));
		expect(parses(page)).toBeLessThanOrEqual(3);
	}
);

const STYLE = '<style>p{--a:1}</style>';

test.each([
	['annotation-xml chain left open', `<math>${'<annotation-xml><noscript>'.repeat(8)}x<b>y</b>`],
	['style in annotation-xml chain', `<math>${'<annotation-xml><style><noscript>'.repeat(8)}x`],
	[
		'svg in annotation-xml chain',
		`<math>${'<annotation-xml><svg><foreignObject><math><noscript>'.repeat(8)}x`
	],
	['breakout chain', `<svg>${'<noscript><p><svg><noscript>'.repeat(8)}x<b>y</b>`],
	['font breakout chain', `<svg>${'<noscript><font color=red><svg><noscript>'.repeat(8)}x`],
	[
		'foreignObject end mismatch chain',
		`<svg>${'<foreignObject><div></foreignObject><noscript><svg>'.repeat(8)}x`
	],
	[
		'CDATA hiding a noscript',
		`<svg><![CDATA[ x > <noscript>${STYLE}</noscript> ]]></svg><noscript><b>z</b></noscript>`
	],
	['CDATA chain', `<svg>${'<noscript><![CDATA[>]]><svg>'.repeat(8)}x`],
	['comment chain', `<svg>${'<noscript><!--</noscript>--><svg>'.repeat(8)}x`],
	[
		'desc, title and foreignObject in turn',
		`<svg>${['<desc>', '<title>', '<foreignObject>']
			.map((p) => `${p}<math><mi><svg><noscript>`)
			.join('')
			.repeat(4)}x`
	],
	['textarea in svg', '<svg><textarea><noscript></textarea><b>x</b></noscript></svg>'],
	['xmp in math', '<math><xmp><noscript></xmp><b>x</b></noscript></math>'],
	['script in svg', '<svg><script><noscript><b>x</b></noscript></script></svg>'],
	['plaintext in svg', '<svg><plaintext><noscript><b>x</b></noscript></svg>'],
	[
		'select in foreignObject',
		'<svg><foreignObject><select><noscript><b>x</b></noscript></select></foreignObject></svg>'
	],
	['svg in noscript text', '<noscript><svg><noscript><b>x</b></noscript></svg></noscript>']
])(
	'an adversarial shape reads as a full load reads it, in a page and a region: %s',
	async (_, body) => {
		const page = `<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
		const real = await full_load(page);
		expect(dump(parse(page).documentElement)).toBe(dump(real.documentElement));
		const alone = await full_load(`<!doctype html><html><head></head><body>${body}`);
		expect(all_shapes(region(body))).toEqual(all_shapes(alone.body));
	}
);

test('a <noscript> in an open root inside a closed root is text as written, never left a stand-in, in a page and a region', () => {
	const inner =
		'<x-c><template shadowrootmode="closed" shadowrootserializable><x-h><template shadowrootmode="open" shadowrootserializable><p><b>x</p><noscript>y</noscript><p>z</p></template></x-h></template></x-c>';
	const page = parse(`<!doctype html><html><head></head><body>${inner}</body></html>`);
	for (const host of [page.querySelector('x-c')!, region(inner).querySelector('x-c')!])
		expect(closed_root_noscripts(host)).toEqual({ texts: ['y'], marked: 0, noembeds: 0 });
});

test.each([
	'<ul><li><template shadowrootmode="closed"><p><b>x</p><noscript>y</noscript><p>z</p></template></li></ul>',
	'<x-h><template shadowrootmode="open"><i>a</i></template><template shadowrootmode="closed"><p><b>x</p><noscript>y</noscript><p>z</p></template></x-h>',
	'<x-h><template shadowrootmode="open"><ul><li><template shadowrootmode="closed"><p><b>x</p><noscript>y</noscript><p>z</p></template></li></ul></template></x-h>',
	'<template><ul><li><template shadowrootmode="closed"><p><b>x</p><noscript>y</noscript><p>z</p></template></li></ul></template>'
])(
	'a closed-mode template that never becomes a root reopens no formatting a full load leaves closed, in a page and a region: %s',
	async (html) => {
		const page = `<!doctype html><html><head></head><body>${html}</body></html>`;
		const real = await full_load(page);
		expect(dump(parse(page).body)).toBe(dump(real.body));
		expect(dump(region(html))).toBe([...real.body.childNodes].map(dump).join(''));
	}
);

test.each([
	['an mglyph after a closed <b> in each mi', '<mi><b></b><mglyph><noscript>'],
	['an mglyph after an empty mglyph in each mi', '<mi><mglyph/><mglyph><noscript>']
])(
	'math the scan misreads at every level, 1000 deep, takes a bounded number of parses, not one per level: %s',
	async (_, level) => {
		const page = `<!doctype html><html><head></head><body><math>${level.repeat(1000)}x</body></html>`;
		expect(parses(page)).toBeLessThanOrEqual(16);
		const real = await full_load(page);
		expect(dump(parse(page).documentElement)).toBe(dump(real.documentElement));
	}
);

const MISREAD_B = '<mi><b></b><mglyph><noscript>';
const MISREAD_G = '<mi><mglyph/><mglyph><noscript>';
const HTML_NOSCRIPT = '<mi><noscript><b>T</b></noscript></mi>';
const misread = (n: number, tail: string, chain = MISREAD_B): string =>
	`<math>${chain.repeat(n)}${tail}`;
test.each([
	['an mi', misread(20, HTML_NOSCRIPT)],
	['an mi after the other chain', misread(20, HTML_NOSCRIPT, MISREAD_G)],
	[
		'a foreignObject',
		misread(20, '<svg><foreignObject><noscript><b>F</b></noscript></foreignObject></svg>')
	],
	['an mi at every level', misread(20, 'x', `${MISREAD_B}<mi><noscript><i>L</i></noscript></mi>`)],
	[
		'an mtext, holding a style',
		misread(20, '<mtext><noscript><style>p{--a:1}</style><b>S</b></noscript></mtext>')
	],
	[
		'an annotation-xml that holds HTML',
		misread(
			20,
			'<annotation-xml encoding="text/html"><noscript><b>A</b></noscript></annotation-xml>'
		)
	],
	['an mi past a chain of 7', misread(7, HTML_NOSCRIPT)],
	['an mi past a chain of 13', misread(13, HTML_NOSCRIPT)],
	[
		'an mi in a closed chain, then a paragraph',
		misread(20, `${HTML_NOSCRIPT}${'</noscript></mglyph></mi>'.repeat(20)}</math><p>after</p>`)
	],
	[
		'an mi before the chain',
		`<math><mi><noscript><b>P</b></noscript></mi>${MISREAD_B.repeat(20)}x`
	],
	[
		'an mi holding a textarea',
		misread(20, '<mi><textarea><noscript></textarea><b>X</b></noscript></mi>')
	],
	['an mi holding a style', misread(20, '<mi><style><noscript></style><b>Y</b></noscript></mi>')],
	['an svg desc', misread(20, '<svg><desc><noscript><b>D</b></noscript></desc></svg>')],
	[
		'a foreignObject after an svg chain',
		`<svg>${'<foreignObject><math></foreignObject><noscript>'.repeat(20)}<foreignObject><noscript><b>Z</b></noscript></foreignObject>`
	]
])(
	'a <noscript> in HTML inside math the scan misread past its pass budget is text as a full load reads it, never live markup, in a page and a region: %s',
	async (_, body) => {
		const page = `<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
		const real = await full_load(page);
		expect(dump(parse(page).documentElement)).toBe(dump(real.documentElement));
		const alone = await full_load(`<!doctype html><html><head></head><body>${body}`);
		expect(dump(region(body))).toBe([...alone.body.childNodes].map(dump).join(''));
	}
);

const FLIPS = '<noscript><math><mi><mglyph></noscript>';
test.each([
	[
		'two math-opening noscripts in an mi, then one in HTML',
		misread(20, `<mi>${FLIPS.repeat(2)}<noscript><b>X</b></noscript></mi>`)
	],
	[
		'one math-opening noscript in an mi, then one in HTML',
		misread(20, `<mi>${FLIPS}<noscript><b>X</b></noscript></mi>`)
	]
])(
	'math whose readings never settle leaves no <noscript> content live and keeps its text, and says so unless it matches a full load, in a page and a region: %s',
	async (_, body) => {
		const said: string[] = [];
		const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
			said.push(args.join(' '));
		});
		try {
			const page = `<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
			const doc = parse(page);
			const alone = region(body);
			for (const root of [doc.body, alone]) {
				expect([...root.querySelectorAll('b')].filter((b) => b.textContent === 'X')).toEqual([]);
				expect(root.textContent).toContain('<b>X</b>');
			}
			const real = await full_load(page);
			if (dump(doc.documentElement) !== dump(real.documentElement))
				expect(said.some((s) => s.includes('noscript_scan_unsettled'))).toBe(true);
		} finally {
			spy.mockRestore();
		}
	}
);

const XHTML_NS = 'http://www.w3.org/1999/xhtml';
const elements_of = (root: ParentNode): Element[] => {
	const out = [...root.querySelectorAll('*')];
	for (const t of root.querySelectorAll('template'))
		out.push(...(t as HTMLTemplateElement).content.querySelectorAll('*'));
	return out;
};
function live_beyond(got: ParentNode, want: ParentNode): string[] {
	const bad: string[] = [];
	const left = new Map<string, number>();
	const key = (e: Element): string =>
		`${e.namespaceURI}|${e.localName}|${e.childElementCount === 0 ? e.textContent : ''}`;
	for (const e of elements_of(want)) left.set(key(e), (left.get(key(e)) ?? 0) + 1);
	for (const e of elements_of(got)) {
		if (e.localName === 'noscript' && e.namespaceURI === XHTML_NS && e.childElementCount > 0)
			bad.push(`live in a noscript: ${e.innerHTML.slice(0, 60)}`);
		const n = left.get(key(e)) ?? 0;
		if (n === 0 && e.namespaceURI === XHTML_NS && /^[XZ]$/.test(e.textContent ?? ''))
			bad.push(`an element a full load lacks: <${e.localName}>${e.textContent}`);
		left.set(key(e), n - 1);
	}
	return bad;
}
const HOLDERS: readonly (readonly [string, string])[] = [
	['an svg title', '<svg><title><noscript><b>Z</b></noscript></title></svg>'],
	[
		'an svg style holding a foreignObject',
		'<svg><style><foreignObject><noscript><b>Z</b></noscript></foreignObject></style></svg>'
	],
	[
		'an svg script holding a foreignObject',
		'<svg><script><foreignObject><noscript><b>Z</b></noscript></foreignObject></script></svg>'
	],
	[
		'an svg textarea holding a foreignObject',
		'<svg><textarea><foreignObject><noscript><b>Z</b></noscript></foreignObject></textarea></svg>'
	],
	['an svg xmp holding a desc', '<svg><xmp><desc><noscript><b>Z</b></noscript></desc></xmp></svg>'],
	[
		'a math style holding an mi',
		'<math><style><mi><noscript><b>Z</b></noscript></mi></style></math>'
	],
	[
		'an svg noscript holding a foreignObject',
		'<svg><noscript><foreignObject><noscript><b>Z</b></noscript></foreignObject></noscript></svg>'
	],
	['an svg title a noscript runs past', '<svg><title><noscript></title><b>Z</b></noscript></svg>']
];
const UNSETTLED: readonly (readonly [string, string])[] = [
	['one math-opening noscript', misread(20, `<mi>${FLIPS}<noscript><b>X</b></noscript></mi>`)],
	[
		'two math-opening noscripts',
		misread(20, `<mi>${FLIPS.repeat(2)}<noscript><b>X</b></noscript></mi>`)
	],
	[
		'the other chain',
		misread(20, `<mi>${FLIPS.repeat(4)}<noscript><b>X</b></noscript></mi>`, MISREAD_G)
	]
];
test.each(
	UNSETTLED.flatMap(([scan, page]) =>
		HOLDERS.flatMap(([holder, html]) => [
			[`${holder} before ${scan}`, `${html}${page}`],
			[`${holder} inside ${scan}`, page.replace('<noscript><b>X</b>', `${html}<noscript><b>X</b>`)]
		])
	)
)(
	'a scan past its budget leaves no element a full load lacks, whatever raw text tag holds the markup, and warns, in a page and a region: %s',
	async (_, body) => {
		const said: string[] = [];
		const spy = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
			said.push(args.join(' '));
		});
		try {
			const page = `<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
			const doc = parse(page);
			const real = await full_load(page);
			expect(live_beyond(doc.body, real.body)).toEqual([]);
			const page_warned = said.some((s) => s.includes('noscript_scan_unsettled'));
			said.length = 0;
			const alone = region(body);
			const real_alone = await full_load(`<!doctype html><html><head></head><body>${body}`);
			expect(live_beyond(alone, real_alone.body)).toEqual([]);
			const region_warned = said.some((s) => s.includes('noscript_scan_unsettled'));
			if (dump(doc.documentElement) !== dump(real.documentElement)) expect(page_warned).toBe(true);
			if (dump(alone) !== [...real_alone.body.childNodes].map(dump).join(''))
				expect(region_warned).toBe(true);
		} finally {
			spy.mockRestore();
		}
	}
);

const live_html = (root: ParentNode): string[] =>
	elements_of(root)
		.filter((e) => e.namespaceURI === XHTML_NS && /^(?:b|i|img)$/.test(e.localName))
		.map((e) => `<${e.localName}>${e.textContent}`)
		.sort();
const lacking = (got: string[], want: string[]): string[] => {
	const left = [...want];
	return got.filter((g) => {
		const at = left.indexOf(g);
		if (at === -1) return true;
		left.splice(at, 1);
		return false;
	});
};
const CDATA_HIDES =
	'<mi><b></b><mglyph><![CDATA[>x<noscript>]]></mglyph></mi></math><style></noscript>]]><b>LIVE</b><img src=x onerror="window.__ogygia_cdata_ran=1"></style>';
test.each([
	...[5, 6, 8].map((n) => [`a chain of ${n}`, `<math>${MISREAD_B.repeat(n)}${CDATA_HIDES}`]),
	[
		'a chain of 5, then a chain past the budget',
		`<math>${MISREAD_B.repeat(5)}<mi><b></b><mglyph><![CDATA[>x<noscript>]]></mglyph></mi></math><style></noscript>]]><b>LIVE</b></style><math>${MISREAD_B.repeat(20)}`
	]
])(
	'a <noscript> the scan reads inside svg or math CDATA is never emptied, so nothing after the CDATA runs or goes live, in a page and a region: %s',
	async (_, body) => {
		const w = window as { __ogygia_cdata_ran?: number };
		w.__ogygia_cdata_ran = 0;
		const page = `<!doctype html><html><head></head><body>${body}<p>end</p></body></html>`;
		const real = await full_load(page);
		const real_alone = await full_load(`<!doctype html><html><head></head><body>${body}`);
		expect(lacking(live_html(parse(page).body), live_html(real.body))).toEqual([]);
		const alone = region(body);
		expect(lacking(live_html(alone), live_html(real_alone.body))).toEqual([]);
		const host = document.createElement('div');
		host.append(alone);
		document.body.append(host);
		await new Promise((done) => setTimeout(done, 200));
		host.remove();
		expect(w.__ogygia_cdata_ran).toBe(0);
	}
);

const HIDES_IN_A_COMMENT = '<noscript><!--</noscript><b>Z</b>-->';
test.each([
	[1, MISREAD_B, 5, 2],
	[2, MISREAD_G, 6, 3],
	[3, MISREAD_B, 13, 6]
])(
	'a scan stopped at a pass limit of %i takes a <noscript> it read as text but the parse put in svg or math for a disagreement, so the comment that <noscript> holds hides what a full load hides',
	async (passes, chain, n, at) => {
		const levels = Array.from({ length: n }, (_, i) =>
			i === at ? chain.replace('<noscript>', HIDES_IN_A_COMMENT) : chain
		);
		const page = `<!doctype html><html><head></head><body><math>${levels.join('')}<svg>${HIDES_IN_A_COMMENT}</noscript></svg><p>end</p></body></html>`;
		const real = await full_load(page);
		expect(live_beyond(scanned(page, passes).doc.body, real.body)).toEqual([]);
	}
);

test('a scan past its budget inside a declarative shadow root shows the rest as text, leaving no mark behind', () => {
	const body = `<div id=h><template shadowrootmode="open">${misread(20, `<mi>${FLIPS}<svg><title><noscript><b>Z</b></noscript></title></svg><noscript><b>X</b></noscript></mi>`)}</template></div><p>after</p>`;
	const root = region(body).querySelector('#h')!.shadowRoot!;
	expect(
		elements_of(root).filter((e) => [...e.attributes].some((a) => a.name.startsWith('data-ogygia')))
	).toEqual([]);
	expect(root.textContent).toContain('<b>X</b>');
	expect(live_html(root).filter((e) => /[XZ]$/.test(e))).toEqual([]);
});

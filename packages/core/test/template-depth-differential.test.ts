// How many <template>s are open where a chunk ends, where its body ends and where its head ends
// (markup-walk.ts `templates_open`, `body_end`, `head_end`), checked against parse5 on pages full
// of templates and of the places a `<template` or `</template` is text: comments, script and
// raw text, attribute values, bogus comments, svg and math, a select. (Left out: a <style> in a
// select or in a template of columns, which the browser drops and the markup model is unsure of.)
import { expect, test } from 'vitest';
import { fc, fuzz, parse_document } from '@ogygia/config/html-fuzz';
import { body_end, head_end, templates_open } from '../src/markup-walk.ts';

type Parsed = {
	nodeName: string;
	childNodes?: Parsed[];
	content?: Parsed;
	attrs?: { name: string; value: string }[];
	namespaceURI?: string;
	sourceCodeLocation?: { endTag?: { startOffset: number } } | null;
};

const HTML_NS = 'http://www.w3.org/1999/xhtml';

/** How many HTML templates hold the `<x-probe>` at the end of `html`, in parse5's tree (null when
 *  there is no probe element: the page ends in raw text or a comment; and when an HTML template
 *  sits in an svg or math `<template>`, where parse5, once that HTML template ends, takes the svg
 *  one for a template when it resets its insertion mode and drops the rest of the page). */
function templates_around_probe(html: string): number | null {
	const doc = parse_document(`${html}<x-probe></x-probe>`) as unknown as Parsed;
	const foreign_template = (n: Parsed, inside: boolean): boolean => {
		if (n.nodeName === 'template' && n.content !== undefined && inside) return true;
		const here = inside || (n.nodeName === 'template' && n.namespaceURI !== HTML_NS);
		return (
			(n.childNodes ?? []).some((c) => foreign_template(c, here)) ||
			(n.content !== undefined && foreign_template(n.content, here))
		);
	};
	if (foreign_template(doc, false)) return null;
	const walk = (n: Parsed, depth: number): number | null => {
		if (n.nodeName === 'x-probe') return depth;
		for (const c of n.childNodes ?? []) {
			const d = walk(c, depth);
			if (d !== null) return d;
		}
		return n.content ? walk(n.content, depth + 1) : null;
	};
	return walk(doc, 0);
}

function find(n: Parsed, name: string): Parsed | null {
	if (n.nodeName === name) return n;
	for (const c of n.childNodes ?? []) {
		const f = find(c, name);
		if (f !== null) return f;
	}
	return null;
}

const TEXTS = [
	'<!-- </template> -->',
	'<!-- <template> -->',
	'<!--</template>',
	'-->',
	'<script>a="</template>"</script>',
	'<script>a="<template>"</script>',
	'<script><!--<script></template></script>--></script>',
	'<script><!--</template>--></script>',
	'<style>/* </template> */</style>',
	'<title></template></title>',
	'<textarea></template></textarea>',
	'<xmp></template></xmp>',
	'<iframe></template></iframe>',
	'<noembed></template></noembed>',
	'<noframes></template></noframes>',
	'<noscript></template></noscript>',
	'<div title="</template>">',
	"<div title='<template>'>",
	'<div title="a>b</template>">',
	'<div a"b c="x></template>">',
	'<div a=x</template>>',
	'<div </template>>',
	'<? </template> >',
	'<! </template> >',
	'</ </template>>',
	'</>',
	'<![CDATA[</template>]]>',
	'<svg><![CDATA[</template>]]></svg>',
	'<svg><template></template></svg>',
	'<svg><template>',
	'<svg><style></template></style></svg>',
	'<svg><title>t</title><path/></svg>',
	'<svg><title><template></title></svg>',
	'<svg><foreignObject><template></foreignObject></svg>',
	'<svg><desc><style></template></style></desc></svg>',
	'<math><mi><template></mi></math>',
	'<math><style></template></style></math>',
	'<svg><div><style></template></style>',
	'<select><template></template></select>',
	'<table><template></template></table>',
	'<template><tr><style></template>',
	'<template shadowrootmode="open"><style>:host{}</style><slot></slot></template>',
	'<template shadowrootmode="open"><!--[--><b class="x">y</b><!--]--></template>',
	'<TEMPLATE>',
	'</TEMPLATE >',
	'<template/>',
	'<template>',
	'<template>',
	'</template>',
	'</template>',
	'<p>x</p>',
	'<div class="a">',
	'</div>',
	'x'
];

const BODY_PIECES = fc.array(fc.constantFrom(...TEXTS), { minLength: 1, maxLength: 12 });

test('templates_open and body_end count the templates the browser has open where a body ends, on pages of templates and of the places their tags are text', () => {
	fuzz(
		BODY_PIECES,
		(pieces) => {
			const html = `<!doctype html><html><head></head><body>${pieces.join('')}`;
			const browser = templates_around_probe(html);
			if (browser === null) return;
			expect(templates_open(html, 0), html).toBe(browser);
			expect(body_end(`${html}</body>`), html).toBe(browser === 0 ? html.length : -1);
		},
		{ runs: 4000 }
	);
});

// (no bare text: text in a head ends it before any </head>, which head_end does not read)
const HEAD_TEXTS = [
	...TEXTS.filter(
		(t) =>
			(t !== 'x' &&
				t !== '-->' &&
				!/<(?:p|div|svg|math|select|table|\/|!\[|textarea|xmp|iframe|noembed|plaintext)\b/i.test(
					t
				)) ||
			t.startsWith('<template')
	),
	'</head>',
	'<!-- </head> -->',
	'<script>a="</head>"</script>',
	'<meta name="x" content="</head>">',
	'<template><div></head></div></template>',
	'<template><svg></head></svg></template>',
	'<template><svg><template></svg></template>',
	'<template><svg><style></template>',
	'<template><math><mi><template></mi></math>',
	'<template><select><template></template></select>',
	'<template><col></template>'
];

const HEAD_PIECES = fc.array(fc.constantFrom(...HEAD_TEXTS), { minLength: 1, maxLength: 10 });

test('head_end takes the </head> the browser ends the head with, on heads of templates and of the places a </head> is text (#2647)', () => {
	fuzz(
		HEAD_PIECES,
		(pieces) => {
			const html = `<!doctype html><html><head>${pieces.join('')}</head><body></body></html>`;
			const head = find(parse_document(html) as unknown as Parsed, 'head');
			const browser = head?.sourceCodeLocation?.endTag?.startOffset ?? -1;
			expect(head_end(html), html).toBe(browser);
		},
		{ runs: 4000 }
	);
});

test('a tag whose name, attribute name, spaces or unquoted value run on and end in a `<` is read in one try, not in every way of cutting the run', () => {
	for (const run of [
		`<${'a'.repeat(64)}<template>`,
		`<div ${'a'.repeat(64)}<template>`,
		`<div ${' '.repeat(64)}<template>`,
		`<div a=${'b'.repeat(64)}<template>`
	]) {
		const html = `<!doctype html><html><head></head><body>${run}<p>x</p>`;
		expect(templates_open(html, 0), run).toBe(templates_around_probe(html));
	}
});

test('a page of millions of plain tags has its templates counted, the search never running out of room', () => {
	expect(templates_open(`${'<b>x</b>'.repeat(3_000_000)}<template>`, 0)).toBe(1);
});

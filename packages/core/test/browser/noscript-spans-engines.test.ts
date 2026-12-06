// DIFFERENTIAL, JUDGED BY THE ENGINE: the noscript scan (runtime/html-sink.ts `noscript_spans`,
// #2523) must find exactly the `<noscript>` elements this engine builds as HTML with scripting on,
// inside and around svg and math, and read each one's text as the engine does. parse5 cannot judge
// here: it closes an svg `<title>` on `</title>` from inside an HTML child, and the engines do not.
import { expect, test } from 'vitest';
import { oracle_cases } from '@ogygia/config/html-fuzz/browser';
import { noscript_spans } from '../../src/runtime/noscript-text.ts';

const PIECES: readonly string[] = [
	'<svg>',
	'</svg>',
	'<svg/>',
	'<math>',
	'</math>',
	'<noscript>',
	'<noscript>',
	'</noscript>',
	'<title>',
	'</title>',
	'<desc>',
	'<foreignObject>',
	'</foreignObject>',
	'<g>',
	'</g>',
	'<circle/>',
	'<svg a=b/>',
	'<foreignObject a=b/>',
	'<mi a=b/>',
	'<g a="b"/>',
	'<mi>',
	'</mi>',
	'<mtext>',
	'<mglyph>',
	'<annotation-xml encoding="text/html">',
	'<annotation-xml>',
	'</annotation-xml>',
	'<style>',
	'</style>',
	'<script>',
	'</script>',
	'<textarea>',
	'</textarea>',
	'<template>',
	'</template>',
	'<b>',
	'</b>',
	'<p>',
	'</p>',
	'<div>',
	'</div>',
	'<br>',
	'</br>',
	'<font color=red>',
	'<font>',
	'<table>',
	'<span>',
	'</span>',
	'<object>',
	'</object>',
	'<marquee>',
	'</marquee>',
	'<applet>',
	'<![CDATA[',
	']]>',
	'<!-- ',
	' -->'
];

/** The text of each HTML `<noscript>` this engine's document parser builds (scripting on), sorted. */
function engine_texts(html: string): string[] {
	const frame = document.createElement('iframe');
	document.body.append(frame);
	try {
		const doc = frame.contentDocument!;
		doc.open();
		// oxlint-disable-next-line typescript/no-deprecated -- the document's own parser, scripting on, as a page is read: DOMParser and innerHTML parse with scripting off
		doc.write(`<!doctype html><body>${html}`);
		doc.close();
		const out: string[] = [];
		const walk = (root: ParentNode): void => {
			for (const el of Array.from(root.querySelectorAll('*'))) {
				if (el.localName === 'noscript' && el.namespaceURI === 'http://www.w3.org/1999/xhtml')
					out.push(el.textContent ?? '');
				if (el.localName === 'template' && el.namespaceURI === 'http://www.w3.org/1999/xhtml')
					walk((el as HTMLTemplateElement).content);
			}
		};
		walk(doc);
		return out.sort();
	} finally {
		frame.remove();
	}
}

test('noscript_spans finds the HTML <noscript> elements this engine builds, inside and around svg and math, with their text (#2523)', () => {
	for (const html of oracle_cases(undefined, undefined, PIECES)) {
		const spans = noscript_spans(html);
		const found: string[] = [];
		for (let k = 0; k < spans.length; k += 4) found.push(html.slice(spans[k + 1], spans[k + 2]));
		expect(found.sort(), html).toEqual(engine_texts(html));
	}
});

test.each([
	'<svg a=b/><noscript>x</noscript></svg>',
	'<svg><foreignObject a=b/><noscript><p>x</p></noscript></foreignObject></svg>',
	'<math><mi a=b/><noscript>x</noscript></math>',
	'<svg a="b"/><noscript>x</noscript>',
	'<svg a/><noscript>x</noscript>',
	'<svg a= /><noscript>x</noscript></svg>',
	"<svg a=b='c/>'><noscript>x</noscript></svg>"
])(
	'noscript_spans reads a `/` that ends an unquoted attribute value as the value’s, never as a tag that closes itself, as this engine does: %s',
	(html) => {
		const spans = noscript_spans(html);
		const found: string[] = [];
		for (let k = 0; k < spans.length; k += 4) found.push(html.slice(spans[k + 1], spans[k + 2]));
		expect(found.sort()).toEqual(engine_texts(html));
	}
);

test.each([
	'<div><object><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<div><marquee><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<div><table><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<span><div><svg></span><noscript><style>p{--a:1}</style></noscript>',
	'<span><p><math></span><noscript><b>x</b></noscript>'
])(
	'noscript_spans keeps an end tag from closing what an element between stands for, a scope edge or a special element, as this engine does: %s',
	(html) => {
		const spans = noscript_spans(html);
		const found: string[] = [];
		for (let k = 0; k < spans.length; k += 4) found.push(html.slice(spans[k + 1], spans[k + 2]));
		expect(found.sort()).toEqual(engine_texts(html));
	}
);

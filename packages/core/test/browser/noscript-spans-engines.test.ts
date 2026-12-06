// DIFFERENTIAL, JUDGED BY THE ENGINE: a page the runtime parses (#2523) must hold exactly the
// HTML `<noscript>` elements this engine's own document parser builds with scripting on, inside and
// around svg, math, tables, lists and forms, each with the text the engine reads. parse5 cannot judge
// here: it closes an svg `<title>` on `</title>` from inside an HTML child, and the engines do not.
import { beforeAll, expect, test } from 'vitest';
import { oracle_cases } from '@ogygia/config/html-fuzz/browser';
import {
	noscript_ready,
	parse_page_document,
	vouch_page_html
} from '../../src/runtime/html-sink.ts';

beforeAll(async () => {
	await noscript_ready('<noscript>');
});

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
	'<form>',
	'</form>',
	'<li>',
	'</li>',
	'<ul>',
	'</ul>',
	'<ol>',
	'</ol>',
	'<dl>',
	'<dd>',
	'</dd>',
	'<button>',
	'</button>',
	'<h1>',
	'</h1>',
	'<h2>',
	'</h2>',
	'</table>',
	'<tr>',
	'</tr>',
	'<td>',
	'</td>',
	'<caption>',
	'</caption>',
	'<tbody>',
	'</tbody>',
	'<a>',
	'</a>',
	'<nobr>',
	'</nobr>',
	'<![CDATA[',
	']]>',
	'<!-- ',
	' -->'
];

const XHTML = 'http://www.w3.org/1999/xhtml';

/** The text of each HTML `<noscript>` under `root`, its templates and its shadow roots included. */
function html_noscript_texts(root: ParentNode, out: string[] = []): string[] {
	for (const el of Array.from(root.querySelectorAll('*'))) {
		if (el.localName === 'noscript' && el.namespaceURI === XHTML) out.push(el.textContent ?? '');
		if (el.localName === 'template' && 'content' in el)
			html_noscript_texts(el.content as DocumentFragment, out);
		if (el.shadowRoot) html_noscript_texts(el.shadowRoot, out);
	}
	return out;
}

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
		return html_noscript_texts(doc).sort();
	} finally {
		frame.remove();
	}
}

/** The text of each HTML `<noscript>` in the runtime's parse of the same page, sorted. */
function parsed_texts(html: string): string[] {
	return html_noscript_texts(
		parse_page_document(vouch_page_html(`<!doctype html><body>${html}`))
	).sort();
}

test('a parsed page holds the HTML <noscript> elements this engine builds, inside and around svg and math, tables, lists and forms, with their text (#2523)', () => {
	for (const html of oracle_cases(undefined, undefined, PIECES))
		expect(parsed_texts(html), html).toEqual(engine_texts(html));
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
	'a `/` that ends an unquoted attribute value is the value’s, never a tag that closes itself, as this engine reads it: %s',
	(html) => expect(parsed_texts(html)).toEqual(engine_texts(html))
);

test.each([
	'<div><object><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<div><marquee><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<div><table><svg></div><noscript><style>p{--a:1}</style></noscript>',
	'<span><div><svg></span><noscript><style>p{--a:1}</style></noscript>',
	'<span><p><math></span><noscript><b>x</b></noscript>',
	'<form><svg></form><noscript><style>p{--a:1}</style></noscript>',
	'<li><ul><svg></li><noscript><style>p{--a:1}</style></noscript>',
	'<p><button></p><svg></button><noscript><style>p{--a:1}</style></noscript>',
	'<h1><span><svg></h2><noscript><style>p{--a:1}</style></noscript>',
	'<table><tr><td><svg></tr><noscript><style>p{--a:1}</style></noscript>',
	'<table><caption><svg></table><noscript><style>p{--a:1}</style></noscript>',
	'<table><tbody><tr><td><svg></tbody><noscript><style>p{--a:1}</style></noscript>'
])(
	'an end tag closes what this engine closes, and no more, so a <noscript> after it is HTML exactly when the engine builds it so: %s',
	(html) => expect(parsed_texts(html)).toEqual(engine_texts(html))
);

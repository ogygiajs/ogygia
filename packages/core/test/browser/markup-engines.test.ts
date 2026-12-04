import { expect, test } from 'vitest';
import { server } from 'vitest/browser';
import { dedent } from '../../src/contract/dedent.ts';
import { MarkupCursor } from '../../src/markup-walk.ts';

/** The elements this engine builds for `html` parsed as a region answer is (template content). */
function built(html: string): string[] {
	const t = document.createElement('template');
	t.innerHTML = html;
	return Array.from(t.content.querySelectorAll('*'), (e) => e.localName);
}

function walked(html: string): { starts: string[]; contested: boolean } {
	const starts: string[] = [];
	const at = new MarkupCursor(html);
	while (at.next()) if (at.kind === 1) starts.push(at.name);
	return { starts, contested: at.contested };
}

test('a CDATA at an integration point with a < before its end is read apart by the engines, and the walk says it is contested', () => {
	const html =
		'<svg><foreignObject><![CDATA[ a > <x-z og-h="0" og-shadow="k"> ]]></foreignObject></svg>';
	const engine = built(html);
	if (server.browser === 'chromium') expect(engine).toEqual(['svg', 'foreignObject', 'x-z']);
	else expect(engine).toEqual(['svg', 'foreignObject']);
	expect(walked(html).contested).toBe(true);
});

test('a CDATA at an integration point with no < before its end is read alike, and nothing is contested', () => {
	const html = '<svg><foreignObject><![CDATA[ a > b ]]><x-z og-h="0"></x-z></foreignObject></svg>';
	expect(built(html)).toEqual(['svg', 'foreignObject', 'x-z']);
	expect(walked(html)).toEqual({ starts: ['svg', 'foreignobject', 'x-z'], contested: false });
});

test('a style in a select is raw text in every engine', () => {
	const html = '<select><style><x-z og-h="0"></style></select>';
	expect(built(html)).toEqual(['select', 'style']);
	expect(walked(html).starts).toEqual(['select', 'style']);
});

test('an end tag that only a <search> stands in front of is read apart by the engines, and the walk says it is contested (review 5 H3)', () => {
	const html = '<x-a><search><svg></x-a><style><x-z og-h="0" og-shadow="k"></style>';
	const engine = built(html);
	if (server.browser === 'firefox')
		expect(engine).toEqual(['x-a', 'search', 'svg', 'style', 'x-z']);
	else expect(engine).toEqual(['x-a', 'search', 'svg', 'style']);
	expect(walked(html).contested).toBe(true);
	expect(walked('<x-card><search></x-card>').contested).toBe(true);
	expect(walked('<x-card><search></search></x-card>').contested).toBe(false);
});

/** The marked elements this engine builds for `html` written into a page (scripting on), each as
 *  its namespace and name. */
let page_frame: HTMLIFrameElement | null = null;

function page_marks(html: string): string {
	if (page_frame === null || !page_frame.isConnected) {
		page_frame = document.createElement('iframe');
		document.body.append(page_frame);
	}
	const d = page_frame.contentDocument!;
	d.open();
	// oxlint-disable-next-line typescript/no-deprecated -- a page is read by the document parser with scripting on, which only document.write gives (DOMParser runs with scripting off)
	d.write(`<!doctype html><body>${html}`);
	d.close();
	const marks: string[] = [];
	for (const el of Array.from(d.body.querySelectorAll('[og-h]'))) {
		const ns = el.namespaceURI ?? '';
		const space = ns.endsWith('svg') ? 'svg:' : ns.endsWith('MathML') ? 'math:' : '';
		marks.push(space + el.localName.toLowerCase());
	}
	return marks.join(' ');
}

/** The marks the walk reads in `html`, as `page_marks` writes them, or null where it says the walk
 *  is contested before its last mark. */
function walked_marks(html: string): string | null {
	const marks: string[] = [];
	for (const at = new MarkupCursor(html); at.next();) {
		if (at.contested) return null;
		if (at.kind === 1 && !at.open.ignored && html.slice(at.start, at.end).includes('og-h'))
			marks.push((at.space ? `${at.space}:` : '') + at.name);
	}
	return marks.join(' ');
}

const STYLE_MARK = '<style><x-z og-h="0" og-shadow="k"></style>';

test('a </select> past an open svg or math closes them, so a later style is raw text in every engine (review 6 H1)', () => {
	for (const html of [
		`<p><select><div><svg></select>${STYLE_MARK}`,
		`<select><div><math></select>${STYLE_MARK}`,
		`<hr><select><h1><p><h1></select><span><math></h1><button>${STYLE_MARK}`
	])
		expect(walked_marks(html), html).toBe(page_marks(html));
});

test('a select is a scope wall that <p> and </div> do not reach past, and <select>, <input>, <option>, <optgroup>, <hr> and </select> close what every engine closes (review 6 H1)', () => {
	for (const html of [
		'<x-card og-h="0"><select><input><b og-h="1"></b></x-card>',
		'<div><select><p og-h="0"></div><svg><style><x-z og-h="1"></style></svg>',
		'<p><select><div></select><svg></p><style><x-z og-h="0"></style>',
		'<x-card og-h="0"><select><select og-h="1"></select></x-card>',
		'<select><option><p><option og-h="0"><svg></p><style><x-z og-h="1"></style>',
		'<select><optgroup><p><hr><svg></p><style><x-z og-h="0"></style>',
		'<select><div><svg></select><style><x-z og-h="0"></style>',
		'<x-card og-h="0">a<frame og-h="1">b</x-card>'
	])
		expect(walked_marks(html), html).toBe(page_marks(html));
});

test('a selectedcontent copies the selected option in some engines, and the walk says it is contested (review 6 M2)', () => {
	const html =
		'<select><button><selectedcontent></selectedcontent></button><option selected><x-card og-h="0">a</x-card></option></select>';
	const copies = page_marks(html).split(' ').length;
	if (server.browser === 'firefox') expect(copies).toBe(1);
	else expect(copies).toBe(2);
	expect(walked(html).contested).toBe(true);
});

const SELECT_ALPHABET = [
	'<select>',
	'</select>',
	'<option>',
	'</option>',
	'<optgroup>',
	'</optgroup>',
	'<hr>',
	'<input>',
	'<div>',
	'</div>',
	'<p>',
	'</p>',
	'<svg>',
	'</svg>',
	'<desc>',
	'<foreignObject>',
	'<math>',
	'<mi>',
	'</math>',
	'<table>',
	'<td>',
	'</table>',
	'<button>',
	'</button>',
	'<b>',
	'</b>',
	'<li>',
	'<ul>',
	'</ul>',
	'<h1>',
	'</h1>',
	'<x-a>',
	'</x-a>',
	'<textarea></textarea>',
	'<keygen>',
	'<form>',
	'</form>',
	'<object>',
	'</object>',
	'<span>',
	'</span>'
];

test('around a select, the walk reads the marks this engine builds, or says it is contested (seeded, the engine as the oracle)', () => {
	let seed = 3;
	const rnd = () => {
		seed = (seed * 1103515245 + 12345) & 0x7fffffff;
		return seed / 0x7fffffff;
	};
	const bad: string[] = [];
	for (let r = 0; r < 2000; r++) {
		let html = '';
		const len = 2 + Math.floor(rnd() * 9);
		for (let k = 0; k < len; k++)
			html += SELECT_ALPHABET[Math.floor(rnd() * SELECT_ALPHABET.length)];
		if (!html.includes('<select>')) html = `<select>${html}`;
		html += STYLE_MARK;
		const walk = walked_marks(html);
		if (walk !== null && walk !== page_marks(html)) bad.push(html);
	}
	expect(bad).toEqual([]);
});

test('a </p> or </br> at an svg or math integration point is read apart by the engines, and the walk says it is contested', () => {
	for (const html of [
		'<x-a><math><mi></p><x-b og-h="2"></x-a>',
		'<x-a><svg><desc></br><x-b og-h="2"></x-a>',
		'<x-a><math><mo></p><x-b og-h="2"></x-a>'
	]) {
		const t = document.createElement('template');
		t.innerHTML = html;
		const foreign = t.content.querySelector('x-b')?.closest('math, svg') != null;
		expect(foreign, html).toBe(server.browser !== 'firefox');
		expect(walked(html).contested, html).toBe(true);
	}
	expect(walked('<x-a><math><mi><b></p><x-b og-h="2"></x-a>').contested).toBe(false);
});

test('a mark comment right after </body> or </html> with an element still open is put outside it by every engine, and the walk says it is contested (review 9 M3)', () => {
	for (const end of ['</body>', '</html>', '</body> </html>']) {
		const frame = document.createElement('iframe');
		document.body.append(frame);
		const d = frame.contentDocument!;
		d.open();
		// oxlint-disable-next-line typescript/no-deprecated -- a page is read by the document parser with scripting on, which only document.write gives (DOMParser runs with scripting off)
		d.write(`<!doctype html><body><div>A${end}<!--og-t 1.0-->B</div>`);
		d.close();
		const div = d.querySelector('div')!;
		expect(
			[...div.childNodes].some((n) => n.nodeType === 8),
			end
		).toBe(false);
		frame.remove();
		const html = `<div>A${end}<!--og-t 1.0-->B</div>`;
		let contested = false;
		for (const at = new MarkupCursor(html); at.next();)
			if (at.kind === 3 && at.contested) contested = true;
		expect(contested, end).toBe(true);
	}
	let after = false;
	const page = dedent`
		<div>A</div></body>
		<!-- a page comment -->
		</html>
	`;
	for (const at = new MarkupCursor(page); at.next();) if (at.contested) after = true;
	expect(after, 'a page that closed its elements before </body> stays uncontested').toBe(false);
});

test('an end tag a <dialog> keeps from closing in Chromium and WebKit closes through it in Firefox, and the walk says it is contested (review 10 H1)', () => {
	const html = `<x-a><dialog><svg></x-a>${STYLE_MARK}`;
	const forged = page_marks(html) === 'svg:x-z';
	expect(forged).toBe(server.browser === 'firefox');
	expect(walked(html).contested).toBe(true);
	expect(walked('<x-a><dialog></dialog></x-a>').contested).toBe(false);
});

test('a formatting end tag with an open <dialog> inside it, which Firefox copies around the dialog, makes the walk contested (seed 5 of review 11)', () => {
	const html = '<i og-h="2">A<dialog>B</i>C</dialog>';
	const frame = document.createElement('iframe');
	document.body.append(frame);
	const d = frame.contentDocument!;
	d.open();
	// oxlint-disable-next-line typescript/no-deprecated -- a page is read by the document parser with scripting on, which only document.write gives
	d.write(`<!doctype html><body>${html}`);
	d.close();
	const copies = d.querySelectorAll('[og-h="2"]').length;
	frame.remove();
	expect(copies > 1).toBe(server.browser === 'firefox');
	expect(walked(html).contested).toBe(true);
	expect(walked('<i og-h="2">A<dialog>B</dialog></i>C').contested).toBe(false);
});

test('text or an element in a <colgroup> closes it, and the browser moves it before the table: the walk is unsure (review 12 HIGH)', () => {
	const unsure = (html: string): string => {
		const at = new MarkupCursor(html);
		while (at.next());
		return at.open.unsure;
	};
	for (const html of [
		'<table><colgroup>Hello<col></table>',
		'<table><colgroup><span>A</span></table>',
		'<table><colgroup><b>A</b><tr><td>B</td></tr></table>',
		'<table><colgroup><col>Z</table>',
		'<table><colgroup> <template>Z</template>Y</table>'
	]) {
		const t = document.createElement('div');
		t.innerHTML = html;
		expect(t.firstChild?.nodeName, html).not.toBe('TABLE');
		expect(unsure(html), html).not.toBe('');
	}
	expect(
		unsure('<table><colgroup> <col> <template>Z</template></colgroup><tr><td>A</td></tr></table>')
	).toBe('');
});

test('an <input type="hidden"> in a table stays in the table in every engine, and the walk stays sure (review 12 MEDIUM)', () => {
	const unsure = (html: string): string => {
		const at = new MarkupCursor(html);
		while (at.next());
		return at.open.unsure;
	};
	for (const html of [
		'<table><input type="hidden"></table>',
		'<table><input type=HIDDEN name=a><tr><td>A</td></tr></table>'
	]) {
		const t = document.createElement('div');
		t.innerHTML = html;
		expect(t.firstChild?.nodeName, html).toBe('TABLE');
		expect(unsure(html), html).toBe('');
	}
	const t = document.createElement('div');
	t.innerHTML = '<table><input type="text"></table>';
	expect(t.firstChild?.nodeName).toBe('INPUT');
	expect(unsure('<table><input type="text"></table>')).not.toBe('');
});

test('a <template> whose first tag is a <col> drops every later tag but <col> and <template> in every engine, and the walk drops them too (sweep seed 19)', () => {
	const marks = (html: string): string[] => {
		const at = new MarkupCursor(html);
		const names: string[] = [];
		while (at.next())
			if (at.kind === 1 && at.open.pushed && at.name.startsWith('x-')) names.push(at.name);
		return at.open.unsure === '' ? names : ['unsure'];
	};
	for (const html of [
		'<template><col><x-card og-h="1">F</x-card></template>',
		'<template>A</title>B</x-card>C<col>D</br>E<x-card og-h="1">F</x-card></template>',
		'<template><col><svg><x-card og-h="1"></x-card></svg></template>'
	]) {
		const t = document.createElement('div');
		t.innerHTML = html;
		const content = (t.firstChild as HTMLTemplateElement).content;
		expect(content.querySelector('x-card'), html).toBe(null);
		expect(marks(html), html).toEqual([]);
	}
	const t = document.createElement('div');
	t.innerHTML = '<template><col><style><x-card og-h="1"></x-card></style></template>';
	expect((t.firstChild as HTMLTemplateElement).content.querySelector('x-card')).not.toBe(null);
	expect(marks('<template><col><style><x-card og-h="1"></x-card></style></template>')).toEqual([
		'unsure'
	]);
});

test('a <form> in a table inside a template, and a start tag the parser ignores where the model is unsure, make the walk contested (review 10 M3)', () => {
	for (const html of [
		'<template><table><form og-h="2">A</form></table></template>',
		'<template><tbody><form og-h="2">A</form></tbody></template>',
		'<template><tr><form og-h="2">A</form></tr></template>',
		'<form><template><table><form og-h="2">A</form></table></template></form>'
	])
		expect(walked(html).contested, html).toBe(true);
	expect(walked('<table><form og-h="2">A</form></table>').contested).toBe(false);
});

test('a second <body> or <html> with an og- attribute, which the browser copies onto the first, makes the walk contested (review 10 L4)', () => {
	for (const html of [
		'<x-card og-h="1"><body og-h="2">A</x-card>',
		'<body><body og-h="2">A',
		'<div>A</div><html og-h="2">'
	]) {
		const frame = document.createElement('iframe');
		document.body.append(frame);
		const d = frame.contentDocument!;
		d.open();
		// oxlint-disable-next-line typescript/no-deprecated -- a page is read by the document parser with scripting on, which only document.write gives
		d.write(`<!doctype html><body>${html}`);
		d.close();
		const copied = d.body.hasAttribute('og-h') || d.documentElement.hasAttribute('og-h');
		frame.remove();
		expect(copied, html).toBe(true);
		expect(walked(html).contested, html).toBe(true);
	}
	expect(walked('<body><body class="a">A').contested).toBe(false);
});

test('a formatting element with an og-h mark that the browser opens again is copied, mark and all, and the walk says it is contested (review 10 sweep)', () => {
	const html = '<p><i og-h="2">A</p>B';
	expect(page_marks(html)).toBe('i i');
	expect(walked(html).contested).toBe(true);
	expect(walked('<p><i>A</p>B').contested).toBe(false);
	expect(walked('<p><i og-h="2">A</i></p>B').contested).toBe(false);
});

test('where the model is unsure (a table in a template, an adoption past a block) with a formatting element with an og-h mark open, the browser may copy it, and the walk says it is contested (review 10 sweep)', () => {
	for (const html of [
		'<template>B<p><b>C<i og-h="2">D</h2></button>E<table>F</object></template>',
		'<x-card><object>A<a>B</mi><div>C<i og-h="2"><x-a><a>D</x-card>',
		'<b>A<div>D<i og-h="4"><td></b>F'
	])
		expect(walked(html).contested, html).toBe(true);
	expect(page_marks('<b>A<div>D<i og-h="4"><td></b>F')).toBe('i i');
	expect(walked('<b>A<div>D<i><td></b>F').contested).toBe(false);
});

test('an end tag that closes a formatting element with an og-h mark past a block makes the browser copy it, mark and all, and the walk says it is contested (review 10 sweep)', () => {
	const html = '<i og-h="2">A<div>B</i>C</div>';
	expect(page_marks(html)).toBe('i i');
	expect(walked(html).contested).toBe(true);
	expect(walked('<i>A<div>B</i>C</div>').contested).toBe(false);
});

test('a table part in a template whose first start tag was not one is dropped by every engine, and the walk drops it too (review 11 H1)', () => {
	const dropped = (html: string): boolean => {
		for (const at = new MarkupCursor(html); at.next();)
			if (at.kind === 1 && html.slice(at.start, at.end).includes('og-h')) return at.open.ignored;
		return false;
	};
	for (const html of [
		'<template><x-y></x-y><tr og-h="2">A</tr></template>',
		'<template>A<div></div><td og-h="2">B</td></template>',
		'<template><span></span><caption og-h="2">C</caption></template>'
	]) {
		const t = document.createElement('div');
		t.innerHTML = html;
		const content = (t.firstElementChild as HTMLTemplateElement).content;
		expect(content.querySelector('[og-h]'), html).toBe(null);
		expect(dropped(html), html).toBe(true);
	}
	expect(dropped('<template><tr><td og-h="2">A</td></tr></template>')).toBe(false);
	expect(walked('<template><style></style><tr><td>A</td></tr></template>').contested).toBe(false);
});

test('text or an element the browser moves out of a table (foster parenting) leaves the walk unsure (review 11 H2)', () => {
	const unsure = (html: string): string => {
		const at = new MarkupCursor(html);
		while (at.next());
		return at.open.unsure;
	};
	for (const html of [
		'<table> A </table>',
		'<table><span>A</span></table>',
		'<table><tr><td>X</td></tr><span>A</span></table>',
		'<table><tbody>A</tbody></table>'
	]) {
		const t = document.createElement('div');
		t.innerHTML = html;
		expect(t.firstChild?.nodeName, html).not.toBe('TABLE');
		expect(unsure(html), html).not.toBe('');
	}
	expect(unsure('<table> \t<tr><td>A</td></tr> </table>')).toBe('');
});

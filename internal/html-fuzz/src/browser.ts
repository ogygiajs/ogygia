/**
 * BROWSER-JUDGED HTML FUZZING: parse5 is a spec parser, but the engines have moved past it in
 * places (the relaxed `<select>` parser, `<selectedcontent>`), so there it cannot judge ogygia's
 * tag walk. These helpers make seeded markup around those places and read each input in the engine
 * the test runs in, through `document.write` (scripting on, as a real page parses; `DOMParser` has
 * scripting off). A test runs in Chromium, Firefox and WebKit and compares the model with each
 * engine's reading: when the model is sure, it must equal every engine, so where the engines split
 * the model must say it is contested.
 *
 *   for (const html of [...ORACLE_CORPUS, ...oracle_cases()]) {
 *     const engine = engine_read(html, ['x-card']);
 *     // the model's marks and the end of its x-card against engine.marks, engine.ids, engine.texts
 *   }
 *
 * Every input holds one `<x-card og-h="1">` (an element a rewrite matches), single upper-case
 * letters as text (each once, so the letters an element holds say where it ends) and a closing
 * `<style><x-z og-h="9" og-shadow="k"></style>`: a style the model takes for svg or math lets it
 * read a mark in raw text.
 *
 * Runs are seeded (314 unless `OGYGIA_FUZZ_SEED` says); `OGYGIA_FUZZ_RUNS` sets how many inputs
 * (default 300; a big local run: `OGYGIA_FUZZ_RUNS=20000`).
 */

declare const __OGYGIA_SIM_ENV__: Readonly<Record<string, string>> | undefined;

/** What an engine built from one input. */
export interface EngineRead {
	/** Each element carrying `og-h`, as `svg:name`, `math:name` or `name`, sorted. */
	marks: string[];
	/** Each such element's `og-h` number, sorted (a copy an engine makes counts twice). */
	ids: number[];
	/** Per name asked for: the upper-case letters inside the first such HTML element, sorted, or
	 *  `null` when the engine built none. */
	texts: Record<string, string | null>;
	/** Per name asked for: the elements around the first such HTML element, outermost first, in
	 *  lower case (a template's content inside its template), or `null` when the engine built none. */
	around: Record<string, string[] | null>;
}

/** The pieces an input is made of: the tags the select rules, the form pointer, adoption, foster
 *  parenting, foreign content and its integration points (start and end tags), and formatting
 *  elements the browser opens again after `</p>` turn on. `#` is a fresh `og-h` number. */
export const ORACLE_PIECES: readonly string[] = [
	'<colgroup>',
	'</colgroup>',
	'<col>',
	'<input type="hidden">',
	'<select>',
	'</select>',
	'<select og-h="#">',
	'<option>',
	'</option>',
	'<optgroup>',
	'</optgroup>',
	'<hr>',
	'<input>',
	'<keygen>',
	'<textarea></textarea>',
	'<div>',
	'</div>',
	'<div og-h="#">',
	'<p>',
	'</p>',
	'<span>',
	'</span>',
	'<h1>',
	'</h1>',
	'<li>',
	'<ul>',
	'</ul>',
	'<button>',
	'</button>',
	'<b>',
	'</b>',
	'<a>',
	'</a>',
	'<form>',
	'</form>',
	'<form og-h="#">',
	'<table>',
	'<td>',
	'</table>',
	'<object>',
	'</object>',
	'<frame og-h="#">',
	'<svg>',
	'</svg>',
	'<svg og-h="#">',
	'<desc>',
	'</desc>',
	'<title>',
	'</title>',
	'<foreignObject>',
	'</foreignObject>',
	'<g>',
	'</g>',
	'<math>',
	'</math>',
	'<mi>',
	'</mi>',
	'<mo>',
	'</mo>',
	'<mn>',
	'<ms>',
	'<mtext>',
	'</mtext>',
	'<annotation-xml encoding="text/html">',
	'</annotation-xml>',
	'<p><b>',
	'<p><i>',
	'</i>',
	'<em>',
	'</em>',
	'<h2>',
	'</h2>',
	'<x-a>',
	'</x-a>',
	'<dialog>',
	'</dialog>',
	'<template>',
	'</template>',
	'<i og-h="#">',
	'<body og-h="#">',
	'<html og-h="#">',
	'<td og-h="#">',
	'<tr og-h="#">',
	'<tbody og-h="#">',
	'<caption og-h="#">',
	'</x-card>',
	'</br>'
];

/** A narrower alphabet for svg and math integration points (desc, title, foreignObject, mi, mo, mn,
 *  ms, mtext, annotation-xml, as start and end tags), HTML inside them, and formatting elements
 *  `</p>` cuts and the browser opens again: inputs that need four of these in a row are rare in
 *  {@link ORACLE_PIECES}. */
export const ORACLE_POINT_PIECES: readonly string[] = [
	'<svg>',
	'</svg>',
	'<svg og-h="#">',
	'<math>',
	'</math>',
	'<desc>',
	'</desc>',
	'<title>',
	'</title>',
	'<foreignObject>',
	'</foreignObject>',
	'<g>',
	'<mi>',
	'</mi>',
	'<mo>',
	'</mo>',
	'<mn>',
	'</mn>',
	'<ms>',
	'</ms>',
	'<mtext>',
	'</mtext>',
	'<annotation-xml encoding="text/html">',
	'</annotation-xml>',
	'<span>',
	'</span>',
	'<div og-h="#">',
	'</div>',
	'<p>',
	'</p>',
	'<b>',
	'</b>',
	'<i>',
	'<a>',
	'<h1>',
	'<h2>',
	'</h2>',
	'<li>',
	'<x-a>',
	'</x-card>',
	'<p><b>1</p>',
	'<div><i>1</div>',
	'<svg><desc>',
	'<svg><g>',
	'<math><mi>',
	'<math><mtext>',
	'<svg><foreignObject>',
	'</br>',
	'<p><b>1</p></br>',
	'</br><h2>',
	'</h1>',
	'<select><option>1</option></br><option>'
];

/** A small alphabet for formatting elements a closing tag cuts and the browser opens again: the tags
 *  that open them again (`</br>`, `<br>`, `<img>`, `<option>`, svg, text) and the rules that ask
 *  for the innermost element (headings, options, implied ends). */
export const ORACLE_REOPEN_PIECES: readonly string[] = [
	'<p><b>1</p>',
	'<p><b><b><b>1</p>',
	'<p><i>1</p>',
	'<h1><p><b>1</p>',
	'</br><h2>',
	'</br><option>',
	'<div><i>1</div>',
	'</br>',
	'<br>',
	'<img>',
	'<h1>',
	'</h1>',
	'<h2>',
	'</h2>',
	'<select>',
	'</select>',
	'<option>',
	'</option>',
	'<svg>',
	'</svg>',
	'<math>',
	'<p>',
	'</p>',
	'<b>',
	'</b>',
	'<li>',
	'<ul>',
	'<button>',
	'</button>',
	'<span>',
	'<x-a>',
	'</x-card>'
];

/** The style that closes every input: raw text in HTML, elements in svg or math. */
export const ORACLE_TAIL = '<style><x-z og-h="9" og-shadow="k"></style>';

/** Inputs found by hand (#2396 reviews 6 and 7), run before the seeded ones. */
export const ORACLE_CORPUS: readonly string[] = [
	'<p><select><div><svg></select><style><x-z og-h="0" og-shadow="k"></style>',
	'<select><div><math></select><style><x-z og-h="0" og-shadow="k"></style>',
	'<hr><select><h1><p><h1></select><span><math></h1><button><style><x-z og-h="0" og-shadow="k"></style>',
	'<x-card og-h="1"><select><input></x-card>A</select>B</x-card>',
	'<x-card og-h="1"><select><div></select>A</x-card>B</div></select>C</x-card>',
	'<x-card og-h="1"><div><select></div>A</x-card>B</select>C</div>D</x-card>',
	'<x-card og-h="1"><select><select></x-card>A</select></select>B</x-card>',
	'<select><x-card og-h="1">A<option><p>B<option>C</x-card>D</p>E</option>F</x-card></select>',
	'<select><x-card og-h="1">A<optgroup><p>B<hr>C</x-card>D</p>E</x-card></select>',
	'<b><x-card og-h="1">A<div>B</b>C</div>D</x-card>',
	'<a><x-card og-h="1">A<div><a>B</x-card>C</div>D</x-card>',
	'<div><form></div><x-card og-h="1">A<form>B</x-card>C</form>D</x-card>',
	'<table><x-card og-h="1">A<form>B</x-card>C</form>D</x-card></table>',
	'<x-card og-h="1"><form><span>A</form>B</x-card>C</span>D</x-card>',
	'<x-card og-h="0">A<frame og-h="1">B</x-card>',
	'<div><form></div><form og-h="1">A</form>',
	'<x-card og-h="0"><select><select og-h="1"></select></x-card>',
	'<select><button><selectedcontent></selectedcontent></button><option selected><x-card og-h="0">A</x-card></option></select>',
	'<svg><desc><span>1</desc><style><x-z og-h="0" og-shadow="k"></style>',
	'<svg><title><span>1</title><style><x-z og-h="0" og-shadow="k"></style>',
	'<math><mi><span>1</mi><style><x-z og-h="0" og-shadow="k"></style>',
	'<math><annotation-xml encoding="text/html"><span>1</annotation-xml><style><x-z og-h="0" og-shadow="k"></style>',
	'<x-card og-h="1"><svg><desc><span>A</desc></svg>B</x-card>C</x-card>',
	'<x-card og-h="1"><svg><title><b>A</title></svg>B</x-card>C<x-b og-h="2"></x-b>',
	'<svg><foreignObject><p><b>1</p>2</foreignObject><style><x-z og-h="0" og-shadow="k"></style>',
	'<svg><foreignObject><div><b>1</div>2</foreignObject><style><x-z og-h="0" og-shadow="k"></style>',
	'<x-card og-h="1"><h1><p><b>A</p>B<h2>C</h2>D</x-card>E</x-card>',
	'<p><foreignObject><svg><x-card og-h="1"></foreignObject><style><x-z og-h="0" og-shadow="k"></style>',
	'<clippath><svg><g></clipPath><style><x-z og-h="0" og-shadow="k"></style>',
	'<svg><foreignObject><p><b>1</p><svg><desc></foreignObject><style><x-z og-h="0" og-shadow="k"></style>',
	'<svg><foreignObject><p><b>1</p><math><mtext></foreignObject><style><x-z og-h="0" og-shadow="k"></style>',
	'<math><mtext><p><b>1</p><math><mi></mtext><style><x-z og-h="0" og-shadow="k"></style>',
	'<x-card og-h="1"><svg><foreignObject><p><b>A</p><svg><desc></foreignObject></svg>B</x-card>C</x-card>',
	'<x-card og-h="0"><svg><foreignObject><div><b>A</div><svg><g></foreignObject></svg></svg>B</x-card>C<x-b og-h="1"></x-b>',
	'<svg><foreignObject><math></foreignObject><svg><g><style><x-z og-h="0" og-shadow="k"></style>',
	'<p><b>A</p><h1></br><h2>B</h2><svg></h1><style><x-z og-h="0" og-shadow="k"></style>',
	'<x-card og-h="1"><p><b>A</p><h1></br><h2>B</x-card>C</h1>D</x-card>E',
	'<x-a><dialog><svg></x-a><style><x-z og-h="0" og-shadow="k"></style>',
	'<x-card og-h="1"><dialog>A</x-card>B</dialog>C</x-card>',
	'<x-card og-h="1"><p>A<dialog>B</x-card>C</p>D</x-card>',
	'<template><b og-h="0">A</b></template>',
	'<template><table><form og-h="2">A</form></table></template>',
	'<template><x-card og-h="1"><tbody><form og-h="2">A</form></x-card></template>',
	'<template><x-card og-h="1"><tr><form og-h="2">A</form></x-card></template>',
	'<form><template><table><form og-h="2">A</form></table></template></form>',
	'<x-card og-h="1"><body og-h="2">A</x-card>',
	'<body><body og-h="2">A',
	'<p><i og-h="2">A</p>B',
	'<x-card og-h="1">A<i og-h="2">B<div>C</i>D</div></x-card>',
	'<x-card og-h="1"><object>A<a>B</mi><div>C<i og-h="2"><x-a><a><template><mn>D<style><x-z og-h="9" og-shadow="k"></style>',
	'<b>A<div>D<x-card og-h="1">E<i og-h="4"><td></b>F<style><x-z og-h="9" og-shadow="k"></style>',
	'<template><x-y></x-y><tr og-h="2">A</tr></template>',
	'<template>A<div></div><td og-h="2">B</td></template>',
	'<template><span></span><caption og-h="2">C</caption></template>',
	'<template><tr og-h="2"><td og-h="3">A</td></tr></template>',
	'<template>A<tr og-h="2">B</option>C<x-card og-h="1">D<select og-h="3">E<caption og-h="4">F</template>',
	'<template>C</br><li>D<table>F<td og-h="2">H<x-card og-h="1">I</x-card></template>',
	'<template><tr><td>A</td></tr><tr og-h="2"><td og-h="3">B</td></tr></template>',
	'<template><tbody><tr og-h="2"><td>A</td></tr></tbody><caption og-h="3">C</caption></template>',
	'<template><colgroup><col og-h="2"></colgroup><tbody og-h="3"></tbody></template>',
	'<template><col og-h="2"><tr og-h="3">A</tr></template>',
	'<template><td>A</td><tr og-h="2"><td og-h="3">B</td></tr></template>',
	'<i og-h="2">A<dialog>B</i>C</dialog>',
	'<table><colgroup>Hello<col></table><x-card og-h="1">A</x-card>',
	'<table><colgroup><x-card og-h="1">A</x-card></table>',
	'<table><input type="hidden"><x-card og-h="1">A</x-card></table>',
	'<math>A<li>B<a>C</object>D<tr og-h="2">E<i og-h="3"></desc>F<input><dialog>G</i>H<x-card og-h="1">I<mn>J'
];

const sim_env: Readonly<Record<string, string | undefined>> =
	(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ??
	(typeof __OGYGIA_SIM_ENV__ !== 'undefined' ? __OGYGIA_SIM_ENV__ : {});

function knob(name: string, fallback: number): number {
	const v = sim_env[name];
	if (v === undefined || v === '') return fallback;
	const n = Number(v);
	if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number, not ${v}`);
	return n;
}

/** The seeded inputs: `runs` of them (`OGYGIA_FUZZ_RUNS`, default 300) from `seed`
 *  (`OGYGIA_FUZZ_SEED`, default 314). The same seed makes the same inputs in every engine. */
export function oracle_cases(
	runs = knob('OGYGIA_FUZZ_RUNS', 300),
	seed = knob('OGYGIA_FUZZ_SEED', 314),
	pieces: readonly string[] = ORACLE_PIECES
): string[] {
	let s = seed >>> 0 || 1;
	const rnd = (n: number): number => {
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		return (s >>> 0) % n;
	};
	const out: string[] = [];
	for (let r = 0; r < runs; r++) {
		const parts: string[] = [];
		const len = 2 + rnd(10);
		for (let k = 0; k < len; k++) parts.push(pieces[rnd(pieces.length)]);
		parts.splice(rnd(parts.length + 1), 0, '<x-card og-h="1">');
		let id = 2;
		let letter = 0;
		let html = '';
		for (const p of parts) {
			html += p.replace('og-h="#"', () => `og-h="${id++}"`);
			if (letter < 26 && rnd(3) !== 0) html += String.fromCharCode(65 + letter++);
		}
		out.push(html + ORACLE_TAIL);
	}
	return out;
}

/** The upper-case letters of `html` outside its tags, sorted: what an element spanning `html`
 *  holds as text, for {@link EngineRead.texts}. */
export function letters_of(html: string): string {
	return (html.replace(/<[^>]*>?/g, '').match(/[A-Z]/g) ?? []).sort().join('');
}

/** `html` as this engine's document parser builds it after `<!doctype html><body>`, read for
 *  {@link EngineRead}: the marks, and the letters inside the first element of each of `names`. */
export function engine_read(html: string, names: readonly string[] = []): EngineRead {
	const frame = document.createElement('iframe');
	document.body.append(frame);
	try {
		const doc = frame.contentDocument!;
		doc.open();
		// oxlint-disable-next-line typescript/no-deprecated -- the document's own parser, scripting on, as a page is read: DOMParser and innerHTML parse with scripting off
		doc.write(`<!doctype html><body>${html}`);
		doc.close();
		const marks: string[] = [];
		const ids: number[] = [];
		const texts: Record<string, string | null> = {};
		const around: Record<string, string[] | null> = {};
		for (const n of names) {
			texts[n] = null;
			around[n] = null;
		}
		const path: string[] = [];
		const walk = (parent: ParentNode): void => {
			for (const el of Array.from(parent.children)) {
				const ns = el.namespaceURI ?? '';
				const space = ns.endsWith('/svg') ? 'svg:' : ns.endsWith('/MathML') ? 'math:' : '';
				const mark = el.getAttribute('og-h');
				if (mark !== null) {
					marks.push(space + el.localName.toLowerCase());
					ids.push(Number(mark));
				}
				if (space === '' && el.localName in texts && texts[el.localName] === null) {
					texts[el.localName] = letters_of(el.innerHTML);
					around[el.localName] = [...path];
				}
				path.push(el.localName.toLowerCase());
				walk(el);
				if (el.localName === 'template' && el.namespaceURI?.endsWith('/xhtml'))
					walk((el as HTMLTemplateElement).content);
				path.pop();
			}
		};
		walk(doc);
		return { marks: marks.sort(), ids: ids.sort((a, b) => a - b), texts, around };
	} finally {
		frame.remove();
	}
}

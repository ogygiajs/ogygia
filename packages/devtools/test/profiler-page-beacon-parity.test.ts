// The page beacon is an inline script and imports nothing, so it carries its own copy of three core
// helpers. Each copy answers exactly as core's does.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
	attr_changes,
	hole_copy_of,
	without_comments,
	without_runtime_marks
} from '@ogygia/core/internal/instruments';
import { fuzz, html_arb, inner_html } from '@ogygia/config/html-fuzz';
import { _restart_page_beacon, type PageBeacon } from '../src/profiler/amondin-standalone.ts';

let page: PageBeacon;
beforeEach(() => {
	vi.stubGlobal('document', {
		readyState: 'complete',
		visibilityState: 'visible',
		querySelector: () => null,
		querySelectorAll: () => [],
		addEventListener: () => {}
	});
	vi.stubGlobal('addEventListener', () => {});
	vi.stubGlobal('location', new URL('http://localhost/'));
	page = _restart_page_beacon();
});
afterEach(() => {
	page.stop();
	vi.unstubAllGlobals();
});

const MARKUP = [
	'<div class="a">x</div>',
	'<!--[--><p data-hydrated="">hi</p><!--]-->',
	'<p data-nested="" data-og-kept="">a<!-- note -->b</p>',
	'<a href=x tabindex="0">y</a>',
	'<b>unclosed <!-- comment',
	'<b>bogus <!b comment',
	'<a title="<!--">y</a><i title="<!--',
	'<p>x</',
	'<p>x<!',
	'<p>x<?',
	'<p>x</ x',
	'<p>x<!-- a --',
	'<!-- a --!><p>x</p>',
	'<!--><p>x</p><!---><i>y</i>',
	'<script>s="<!--"</script><p>y</p><!--z-->',
	'<a title="<!--">y</a><!--z-->',
	''
];

test("bare() is core's without_runtime_marks(without_comments())", () => {
	for (const m of MARKUP) expect(page.bare(m)).toBe(without_runtime_marks(without_comments(m)));
});

test("attr_changes() is core's", () => {
	const pairs: [string, string][] = [
		['<div class="a">x</div>', '<div class="b">x</div>'],
		['<a href=x>y</a>', '<a href=x tabindex="0" aria-hidden=\'true\'>y</a>'],
		['<p>a</p>', '<p>b</p>'],
		['<p>a</p>', '<div>a</div>'],
		['<i id="1" hidden>z</i>', '<i id="1">z</i>'],
		['<p>x<!', '<p>x<?'],
		['<p class="a">x<!', '<p class="b">x'],
		['<p class="a">x<?', '<p class="b">x'],
		['<p class="a">x<!', '<p class="b">x<!-']
	];
	for (const [a, b] of pairs) expect(page.attr_changes(a, b)).toEqual(attr_changes(a, b));
});

// (the beacon reads what `innerHTML` writes, comments out; core reads it with its tag walk: the two
// answer alike over generated pages holding `>`, `<`, quotes and entities in values, #1370)
const SERIALIZED = html_arb({
	tags: ['div', 'a', 'img', 'script', 'style', 'textarea', 'title', 'noscript', 'p', 'x-widget'],
	attrs: ['class', 'href', 'data-x', 'aria-label', 'hidden'],
	values: ['one', 'two'],
	texts: ['if(a<b)go()', '</p>', 'x > y']
});

test("attr_changes() is core's over serialized markup", () => {
	fuzz(
		SERIALIZED,
		(html) => {
			const a = without_comments(inner_html(html));
			for (const b of [
				a,
				without_comments(inner_html(html.replaceAll('one', 'two'))),
				without_comments(inner_html(html.replaceAll('if(a<b)', 'if(b<a)')))
			])
				expect(page.attr_changes(a, b), `${a}\n${b}`).toEqual(attr_changes(a, b));
		},
		{ runs: 500 }
	);
});

const SERIALIZED_FOREIGN = html_arb({
	tags: ['div', 'svg', 'math', 'foreignObject', 'mi', 'g', 'style', 'script', 'title', 'p'],
	attrs: ['class', 'data-x'],
	values: ['one', 'two'],
	texts: ['<b class="one">x</b>', 'if(a<b)go()', 'x > y']
});

test("attr_changes() is core's over serialized markup with svg and math in it", () => {
	fuzz(
		SERIALIZED_FOREIGN,
		(html) => {
			const a = without_comments(inner_html(html));
			const b = without_comments(inner_html(html.replaceAll('one', 'two')));
			expect(page.attr_changes(a, b), `${a}\n${b}`).toEqual(attr_changes(a, b));
		},
		{ runs: 500 }
	);
});

const SELF_CLOSING_PIECES = [
	'<svg/>',
	'<math/>',
	'<svg><g/></svg>',
	'<svg><g/><title>t</title></svg>',
	'<svg><title><b class=x>b</b></title></svg>',
	'<math><mi/><mi>m</mi></math>',
	'<style>a<b class=x></style>',
	'<b class=x>b</b>',
	'<p>p</p>'
];

test("attr_changes() is core's over raw markup with foreign tags closed by />", () => {
	const cases = [
		'<svg/><style>a<b class=x></style>',
		'<svg><g/><title><b class=x>b</b></title></svg><style><b class=x></style>'
	];
	let s = 7;
	const rnd = (n: number): number => {
		s = (s * 1103515245 + 12345) & 0x7fffffff;
		return s % n;
	};
	for (let r = 0; r < 2000; r++) {
		let html = '';
		for (let k = 2 + rnd(8); k > 0; k--)
			html += SELF_CLOSING_PIECES[rnd(SELF_CLOSING_PIECES.length)];
		cases.push(html);
	}
	for (const a of cases) {
		const b = a.replaceAll('class=x', 'class=y');
		expect(page.attr_changes(a, b), a).toEqual(attr_changes(a, b));
	}
});

test("copy_of() is core's hole_copy_of", () => {
	for (const e of [
		'/r?id=1&props=eyJhIjoxfQ',
		'/r?props=abc&id=2',
		'/r?id=3',
		'/r?id=4&props=',
		'/r?id=5&props=eyJsb25nIjoieHh4eHh4eHh4eHh4eHh4eHh4eHh4In0&exp=9'
	])
		expect(page.copy_of(e)).toBe(hole_copy_of(e));
});

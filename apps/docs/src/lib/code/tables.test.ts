import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from 'mdsvex/compile';
import { compile as compile_svelte } from 'svelte/compiler';
import { dedent } from '@ogygia/core/plugin/utils';
import { tables, waive } from './tables.ts';
import { Rewrite, WrittenPages } from './written.ts';
import { page_of as paired } from './pairs.ts';

const page_of = (md: string) => paired('/app/src/content/docs/x/+doc.svx', md, new WrittenPages());

const WAIVER = '<!-- svelte-ignore a11y_no_noninteractive_tabindex -->';

const render = (md: string): string =>
	compile(page_of(md) ?? md, { highlight: false, parse_plugins: [tables] }).code;

const TWO_WAY = dedent`
	|  | A | B |
	| --- | :-: | --- |
	| one | *x* | y |
	| two | x | y |
`;

test('a table at the top level and one nested in a list both take keyboard focus', () => {
	const html = render(dedent`
		| a |
		| --- |
		| 1 |

		- item

		  | b |
		  | --- |
		  | 2 |
	`);
	assert.equal(html.match(/<table tabindex="0">/g)?.length, 2);
});

test('a table with a blank top-left heading names each row by its first cell', () => {
	const html = render(TWO_WAY);
	assert.match(html, /<thead><tr><td><\/td><th align="center">A<\/th><th>B<\/th><\/tr><\/thead>/);
	assert.match(
		html,
		/<tr><th scope="row">one<\/th><td align="center"><strong>x<\/strong><\/td><td>y<\/td><\/tr>/
	);
	assert.match(html, /<tr><th scope="row">two<\/th>/);
	assert.match(html, /<table tabindex="0">/);
});

test('a table with a named top-left heading keeps plain cells', () => {
	const html = render(dedent`
		| Page | What |
		| --- | --- |
		| one | x |
	`);
	assert.doesNotMatch(html, /scope="row"/);
	assert.match(html, /<td>one<\/td>/);
});

test('each table follows the waiver for Svelte’s focusable-table check, once', () => {
	const md = dedent`
		| a |
		| --- |
		| 1 |

		para

		> | b |
		> | --- |
		> | 2 |
	`;
	const nested = dedent`
		- item

		  ${TWO_WAY.replaceAll('\n', '\n  ')}
	`;
	assert.equal(page_of(md)!.split(WAIVER).length - 1, 2);
	assert.match(page_of(md)!, /> <!-- svelte-ignore a11y_no_noninteractive_tabindex -->\n> \| b \|/);
	for (const page of [md, TWO_WAY, nested])
		assert.deepEqual(
			compile_svelte(render(page), { generate: 'server' }).warnings.map((w) => w.code),
			[]
		);
});

test('a table in a paired section moves with its words and keeps its waiver, once', () => {
	const md = dedent`
		## Setup

		| a |
		| --- |
		| 1 |

		\`\`\`js
		run();
		\`\`\`
	`;
	const out = page_of(md)!;
	assert.equal(out.split(WAIVER).length - 1, 1);
	assert.match(
		out,
		/<div class="og-words">[\s\S]*<!-- svelte-ignore [^>]*-->\n\| a \|[\s\S]*<div class="og-codes">/
	);
	assert.equal(page_of(md.replaceAll('\n', '\r\n')), out);
});

test('a page with neither a table nor an example is left as it is, line ends too', () => {
	assert.equal(page_of('para\r\n\r\nmore\r\n'), null);
});

test('nothing but tables is touched', () => {
	const md = dedent`
		para

		\`\`\`md
		| a |
		| --- |
		\`\`\`
	`;
	const paired = page_of(md)!;
	assert.ok(!paired.includes(WAIVER));
	assert.equal(render(md), compile(paired, { highlight: false }).code);
});

test('an offset moves by the waivers written before it, read in any order of table starts', () => {
	const md = dedent`
		a
		| x |
		b
		| y |
		c
	`;
	const page = new Rewrite(md, null);
	const moved = waive(page, md, [10, 2]);
	const out = page.text;
	const one = WAIVER.length + 1;
	assert.equal(
		out,
		dedent`
			a
			${WAIVER}
			| x |
			b
			${WAIVER}
			| y |
			c
		`
	);
	assert.deepEqual([0, 2, 3, 10, 11, md.length].map(moved), [
		0,
		2,
		3 + one,
		10 + one,
		11 + 2 * one,
		md.length + 2 * one
	]);
	for (const offset of [3, 11]) assert.equal(out[moved(offset)], md[offset]);
});

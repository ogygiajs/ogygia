import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from 'mdsvex/compile';
import { compile as compile_svelte } from 'svelte/compiler';
import { dedent } from '@ogygia/core/plugin/utils';
import { tables, with_waivers } from './tables.ts';

const WAIVER = '<!-- svelte-ignore a11y_no_noninteractive_tabindex -->';

const render = (md: string): string =>
	compile(with_waivers(md) ?? md, { highlight: false, parse_plugins: [tables] }).code;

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
	assert.equal(with_waivers(md)!.split(WAIVER).length - 1, 2);
	assert.match(
		with_waivers(md)!,
		/> <!-- svelte-ignore a11y_no_noninteractive_tabindex -->\n> \| b \|/
	);
	for (const page of [md, TWO_WAY, nested])
		assert.deepEqual(
			compile_svelte(render(page), { generate: 'server' }).warnings.map((w) => w.code),
			[]
		);
});

test('nothing but tables is touched', () => {
	const md = dedent`
		para

		\`\`\`md
		| a |
		| --- |
		\`\`\`
	`;
	assert.equal(with_waivers(md), null);
	assert.equal(render(md), compile(md, { highlight: false }).code);
});

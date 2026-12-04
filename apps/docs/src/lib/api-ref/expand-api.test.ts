import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedent } from '@ogygia/core/plugin/utils';
import { code_of, hook } from '../vite-hooks.ts';
import { expandApi } from './expand-api.ts';

const run = (code: string, id: string, watched: string[] = []) =>
	hook(expandApi(), 'transform', watched)(code, id);

const PAGE = dedent`
	# Api

	> MODULE: @ogygia/content
`;

const ID = '/app/src/content/docs/api/+doc.svx';

test('a page imported as text (?raw, ?url, ?inline) is left as written: its directive is not expanded', async () => {
	for (const q of ['?raw', '?url', '?inline']) assert.equal(await run(PAGE, `${ID}${q}`), null);
});

test('a page with no directive is left alone', async () => {
	assert.equal(
		await run(
			dedent`
				# Api

				No reference here.
			`,
			ID
		),
		null
	);
});

test('the d.ts files a reference reads are watched, so a build:lib in dev recompiles the page', async () => {
	const watched: string[] = [];
	await run(PAGE, ID, watched);
	assert.ok(watched.length > 0);
	assert.ok(watched.every((file) => file.endsWith('.d.ts')));
});

test('a build reads the d.ts stamps once for all its pages, and again after a d.ts changes', async (t) => {
	const plugin = expandApi();
	const transform = hook(plugin, 'transform');
	const reads = t.mock.method(fs, 'readdirSync');
	const page = () => transform(PAGE, ID);
	await page();
	const first = reads.mock.callCount();
	assert.ok(first > 0);
	await page();
	await page();
	assert.equal(reads.mock.callCount(), first);
	await hook(plugin, 'watchChange')('/app/node_modules/@ogygia/content/dist/index.d.ts');
	await page();
	assert.equal(reads.mock.callCount(), first * 2);
});

test('a page whose frontmatter only a lenient parser reads (title: @ogygia/content) still expands', async () => {
	const out = code_of(
		await run(
			dedent`
				---
				title: @ogygia/content
				---

				> MODULE: @ogygia/content
			`,
			ID
		)
	);
	assert.ok(out !== null);
	assert.match(out, /title: @ogygia\/content/);
	assert.doesNotMatch(out, /> MODULE:/);
});

test('a brace the reference writes outside its code is a character, and inside its code stays a brace', async () => {
	const out = code_of(await run(PAGE, ID));
	assert.ok(out !== null);
	assert.match(out, /&#123;[^\n]*&#125;/);
	assert.match(out, /```[^`]*\{[^`]*```/);
});

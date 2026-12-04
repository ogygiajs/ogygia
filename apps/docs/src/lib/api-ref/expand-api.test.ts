import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Plugin } from 'vite';
import { dedent } from '@ogygia/core/plugin/utils';
import { expandApi } from './expand-api.ts';

type Transform = (this: unknown, code: string, id: string) => Promise<unknown>;

const run = (code: string, id: string, watched: string[] = []) =>
	(expandApi().transform as Plugin['transform'] & Transform).call(
		{ addWatchFile: (file: string) => watched.push(file), warn() {} },
		code,
		id
	);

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
	const transform = plugin.transform as Plugin['transform'] & Transform;
	const ctx = { addWatchFile() {}, warn() {} };
	const reads = t.mock.method(fs, 'readdirSync');
	const page = () => transform.call(ctx, PAGE, ID);
	await page();
	const first = reads.mock.callCount();
	assert.ok(first > 0);
	await page();
	await page();
	assert.equal(reads.mock.callCount(), first);
	(plugin.watchChange as (id: string) => void)('/app/node_modules/@ogygia/content/dist/index.d.ts');
	await page();
	assert.equal(reads.mock.callCount(), first * 2);
});

test('a page whose frontmatter only a lenient parser reads (title: @ogygia/content) still expands', async () => {
	const out = await run(
		dedent`
			---
			title: @ogygia/content
			---

			> MODULE: @ogygia/content
		`,
		ID
	);
	assert.ok(out && typeof out === 'object' && 'code' in out && typeof out.code === 'string');
	assert.match(out.code, /title: @ogygia\/content/);
	assert.doesNotMatch(out.code, /> MODULE:/);
});

test('a brace the reference writes outside its code is a character, and inside its code stays a brace', async () => {
	const out = await run(PAGE, ID);
	assert.ok(out && typeof out === 'object' && 'code' in out && typeof out.code === 'string');
	assert.match(out.code, /&#123;[^\n]*&#125;/);
	assert.match(out.code, /```[^`]*\{[^`]*```/);
});

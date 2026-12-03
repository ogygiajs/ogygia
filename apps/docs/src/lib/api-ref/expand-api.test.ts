// The API reference pre-transform, run by plain node: `node --test src/lib/api-ref/expand-api.test.ts`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Plugin } from 'vite';
import { expandApi } from './expand-api.ts';

type Transform = (this: unknown, code: string, id: string) => Promise<unknown>;

const run = (code: string, id: string) =>
	(expandApi().transform as Plugin['transform'] & Transform).call(
		{ addWatchFile() {}, warn() {} },
		code,
		id
	);

const PAGE = '# Api\n\n> MODULE: @ogygia/content\n';

test('a page imported as text (?raw, ?url, ?inline) is left as written: its directive is not expanded', async () => {
	for (const q of ['?raw', '?url', '?inline'])
		assert.equal(await run(PAGE, `/app/src/content/docs/api/+doc.svx${q}`), null);
});

test('a page with no directive is left alone', async () => {
	assert.equal(
		await run('# Api\n\nNo reference here.\n', '/app/src/content/docs/api/+doc.svx'),
		null
	);
});

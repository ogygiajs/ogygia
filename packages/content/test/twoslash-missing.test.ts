import { beforeEach, expect, it, vi } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';

const missing = vi.hoisted(() => new Set<string>());

const not_found = vi.hoisted(
	() => (name: string) =>
		Object.assign(new Error(`Cannot find package '${name}' imported from /app/x.js`), {
			code: 'ERR_MODULE_NOT_FOUND'
		})
);

vi.mock('@twinkleplop/twoslash', async (importOriginal) => {
	if (missing.has('@twinkleplop/twoslash')) throw not_found('@twinkleplop/twoslash');
	return importOriginal();
});

vi.mock('@twinkleplop/twoslash-svelte', async (importOriginal) => {
	if (missing.has('@twinkleplop/twoslash-svelte')) throw not_found('@twinkleplop/twoslash-svelte');
	return importOriginal();
});

beforeEach(() => {
	missing.clear();
	vi.resetModules();
});

it('twoslash on without @twinkleplop/twoslash installed fails the build, naming the package', async () => {
	missing.add('@twinkleplop/twoslash');
	await expect(
		highlight('let a = 1;', 'ts', { highlight: { twoslash: true } }, 'twoslash')
	).rejects.toMatchObject({
		code: 'content_twoslash_missing',
		message: expect.stringContaining(
			"highlight()'s highlight.twoslash needs @twinkleplop/twoslash,"
		)
	});
});

it('svelte twoslash without @twinkleplop/twoslash-svelte installed fails the build, naming that package', async () => {
	missing.add('@twinkleplop/twoslash-svelte');
	await expect(
		highlight('let a = 1;', 'ts', {
			highlight: { twoslash: { svelte: true } }
		})
	).rejects.toMatchObject({
		code: 'content_twoslash_missing',
		message: expect.stringContaining(
			"highlight()'s highlight.twoslash needs @twinkleplop/twoslash-svelte,"
		)
	});
});

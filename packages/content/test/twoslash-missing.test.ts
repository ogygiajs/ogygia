import { beforeEach, expect, it, vi } from 'vitest';

const missing = new Set<string>();

const not_found = (name: string) =>
	Object.assign(new Error(`Cannot find package '${name}' imported from /app/x.js`), {
		code: 'ERR_MODULE_NOT_FOUND'
	});

beforeEach(() => {
	missing.clear();
	vi.resetModules();
	vi.doMock('@twinkleplop/twoslash', async (importOriginal) => {
		if (missing.has('@twinkleplop/twoslash')) throw not_found('@twinkleplop/twoslash');
		return importOriginal();
	});

	vi.doMock('@twinkleplop/twoslash-svelte', async (importOriginal) => {
		if (missing.has('@twinkleplop/twoslash-svelte'))
			throw not_found('@twinkleplop/twoslash-svelte');
		return importOriginal();
	});
});

it('twoslash on without @twinkleplop/twoslash installed fails the build, naming the package', async () => {
	missing.add('@twinkleplop/twoslash');
	const { highlight } = await import('../src/markdown/highlight.ts');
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
	const { highlight } = await import('../src/markdown/highlight.ts');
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

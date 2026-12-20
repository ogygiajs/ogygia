import { beforeEach, expect, it, vi } from 'vitest';

const LOAD_FAILED_FROM_HIGHLIGHT_RE =
	/highlight\(\)'s highlight\.twoslash loads @twinkleplop\/twoslash, .*Unexpected token in its bundle/;

const broken = new Set<string>();

beforeEach(() => {
	broken.clear();
	vi.resetModules();
	vi.doMock('@twinkleplop/twoslash', async (importOriginal) => {
		if (broken.has('@twinkleplop/twoslash'))
			throw new SyntaxError('Unexpected token in its bundle');
		return importOriginal();
	});

	vi.doMock('@twinkleplop/twoslash-svelte', async (importOriginal) => {
		if (broken.has('@twinkleplop/twoslash-svelte'))
			throw Object.assign(
				new Error(
					"Cannot find package 'typescript' imported from /app/node_modules/@twinkleplop/twoslash-svelte/dist/index.js"
				),
				{ code: 'ERR_MODULE_NOT_FOUND' }
			);
		return importOriginal();
	});
});

it('an installed twoslash package that fails to load is not reported as missing: its own code names the cause', async () => {
	broken.add('@twinkleplop/twoslash');
	const { highlight } = await import('../src/markdown/highlight.ts');
	await expect(
		highlight('let a = 2;', 'ts', { highlight: { twoslash: true } }, 'twoslash')
	).rejects.toMatchObject({
		code: 'content_twoslash_load_failed',
		message: expect.stringMatching(LOAD_FAILED_FROM_HIGHLIGHT_RE)
	});
});

it('a package twoslash-svelte needs that is missing is reported as a load failure of twoslash-svelte, naming the cause', async () => {
	broken.add('@twinkleplop/twoslash-svelte');
	const { highlight } = await import('../src/markdown/highlight.ts');
	await expect(
		highlight('let a = 3;', 'ts', { highlight: { twoslash: { svelte: true } } })
	).rejects.toMatchObject({
		code: 'content_twoslash_load_failed',
		message: expect.stringContaining("Cannot find package 'typescript'")
	});
});

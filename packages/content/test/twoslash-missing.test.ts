import { beforeEach, expect, it, vi } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';

const missing = vi.hoisted(() => new Set<string>());

vi.mock('@twinkleplop/twoslash', async (importOriginal) => {
	if (missing.has('@twinkleplop/twoslash')) throw new Error('Cannot find package');
	return importOriginal();
});

vi.mock('@twinkleplop/twoslash-svelte', async (importOriginal) => {
	if (missing.has('@twinkleplop/twoslash-svelte')) throw new Error('Cannot find package');
	return importOriginal();
});

beforeEach(() => {
	missing.clear();
	vi.resetModules();
});

it('twoslash on without @twinkleplop/twoslash installed fails the build, naming the package', async () => {
	missing.add('@twinkleplop/twoslash');
	await expect(
		highlight('let a = 1;', 'ts', { langs: ['ts'], highlight: { twoslash: true } }, 'twoslash')
	).rejects.toMatchObject({
		code: 'content_twoslash_missing',
		message: expect.stringContaining('needs @twinkleplop/twoslash,')
	});
});

it('svelte twoslash without @twinkleplop/twoslash-svelte installed fails the build, naming that package', async () => {
	missing.add('@twinkleplop/twoslash-svelte');
	await expect(
		highlight('let a = 1;', 'ts', {
			langs: ['ts', 'svelte'],
			highlight: { twoslash: { svelte: true } }
		})
	).rejects.toMatchObject({
		code: 'content_twoslash_missing',
		message: expect.stringContaining('needs @twinkleplop/twoslash-svelte,')
	});
});

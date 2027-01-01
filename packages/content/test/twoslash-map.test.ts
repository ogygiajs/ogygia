import { expect, it, vi } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';
import { ogygiaPreprocess } from '../src/markdown/index.ts';

it("a map of language to highlighter is mdsvex's own twoslash option, passed straight through", async () => {
	const seen: string[] = [];
	const twoslash = {
		typescript: (code: string) => {
			seen.push(code);
			return `<pre class="from-the-map"><code>${code}</code></pre>`;
		}
	};
	const options = { highlight: { twoslash } };
	expect(await highlight('const a = 1;', 'ts', options, 'twoslash')).toContain('from-the-map');
	expect(await highlight('const b = 2;', 'ts', options)).not.toContain('from-the-map');
	expect(seen).toEqual(['const a = 1;']);
});

it('an empty twoslash map is a map of no checkers, as mdsvex takes it: a twoslash fence renders plain', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const out = await highlight('const a = 1;', 'ts', { highlight: { twoslash: {} } }, 'twoslash');
		expect(out).toContain('twinkleplop');
		expect(String(warn.mock.calls[0]?.[0])).toContain(
			"highlight()'s highlight.twoslash has no checker"
		);
	} finally {
		warn.mockRestore();
	}
});

it('a twoslash object that is neither { svelte } nor a map of highlighters fails with a code, naming the key as highlight() was given it', async () => {
	for (const twoslash of [
		{ svelte: true, typescript: (c: string) => c },
		{ svelte: 'yes' },
		{ typescript: true }
	])
		await expect(
			// @ts-expect-error -- each is a twoslash value of the wrong shape, passed to see it refused
			highlight('const a = 1;', 'ts', { highlight: { twoslash } }, 'twoslash')
		).rejects.toMatchObject({
			code: 'content_twoslash_invalid',
			message: expect.stringContaining("highlight()'s highlight.twoslash is an object")
		});
});

it('a bad twoslash value fails when the markdown config is read, before any fence renders, naming markdown.highlight.twoslash', () => {
	// @ts-expect-error -- svelte takes a boolean, passed a string to see it refused
	expect(() => ogygiaPreprocess({ highlight: { twoslash: { svelte: 'yes' } } })).toThrow(
		expect.objectContaining({
			code: 'content_twoslash_invalid',
			message: expect.stringContaining('markdown.highlight.twoslash is an object')
		})
	);
});

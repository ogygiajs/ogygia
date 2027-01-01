import { expect, it } from 'vitest';
import { ogygiaPreprocess } from '../src/markdown/index.ts';

it('a highlighter mdsvex cannot start fails the page with content_markdown_compile_failed', async () => {
	const pp = ogygiaPreprocess({ highlight: { languages: { a: 'b', b: 'a' } } });
	await expect(
		pp.markup!({ content: '# Hi\n', filename: '/x/start-failed.md' })
	).rejects.toMatchObject({
		code: 'content_markdown_compile_failed',
		message: expect.stringContaining('alias cycle in highlight.languages')
	});
});

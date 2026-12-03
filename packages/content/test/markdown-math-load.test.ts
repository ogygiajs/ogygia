import { expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess } from '../src/markdown/index.ts';

const loads = vi.hoisted(() => ({ fail: true }));

vi.mock('mdsvex/math', async (importOriginal) => {
	const real = await importOriginal<typeof import('mdsvex/math')>();
	return {
		...real,
		load_math: (options: Parameters<typeof real.load_math>[0]) =>
			loads.fail ? Promise.reject(new Error('katex is not installed')) : real.load_math(options)
	};
});

it('a math renderer that does not load fails the page coded, and the next compile loads it again', async () => {
	const pp = ogygiaPreprocess({ math: { renderer: 'temml' } });
	const content = dedent`
		\`\`\`math
		x
		\`\`\`
	`;
	const page = { content, filename: '/x/math-load.md' };
	await expect(pp.markup!(page)).rejects.toMatchObject({
		code: 'content_markdown_compile_failed',
		message: expect.stringContaining('katex is not installed')
	});
	loads.fail = false;
	const out = (await pp.markup!(page)) as { code: string };
	expect(out.code).toContain('<math');
});

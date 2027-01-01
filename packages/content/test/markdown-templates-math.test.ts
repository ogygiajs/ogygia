import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { dedent } from '@ogygia/core/plugin/utils';
import { ogygiaPreprocess, type MarkdownOptions } from '../src/markdown/index.ts';
import { compiled } from './_compile.ts';

let n = 0;
const render = async (options: MarkdownOptions, src: string, file = 'page'): Promise<string> => {
	return compiled(ogygiaPreprocess(options), { content: src, filename: `/x/${file}-${n++}.md` });
};

describe("mdsvex's templates, passed through", () => {
	const templates = {
		default: { specifier: '/x/Post.svelte' },
		blog: { specifier: '/x/Blog.svelte' }
	};

	it('a page is wrapped in the default template', async () => {
		const code = await render({ templates }, '# Hi');
		expect(code).toContain('/x/Post.svelte');
		expect(code).not.toContain('/x/Blog.svelte');
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});

	it("a page's frontmatter template key picks one", async () => {
		const code = await render(
			{ templates },
			dedent`
				---
				template: blog
				---

				# Hi
			`
		);
		expect(code).toContain('/x/Blog.svelte');
	});

	it('selectTemplate picks one for a page whose frontmatter names none, by its file', async () => {
		const code = await render(
			{ templates, selectTemplate: (file) => (file?.includes('/x/blog-') ? 'blog' : undefined) },
			'# Hi',
			'blog'
		);
		expect(code).toContain('/x/Blog.svelte');
	});

	it('defaultTemplate stands in for the default entry', async () => {
		const code = await render({ templates, defaultTemplate: 'blog' }, '# Hi');
		expect(code).toContain('/x/Blog.svelte');
		expect(code).not.toContain('/x/Post.svelte');
	});

	it('the layout option fails the build, naming templates', async () => {
		// @ts-expect-error -- layout is a removed option, passed to see it refused
		expect(() => ogygiaPreprocess({ layout: './L.svelte' })).toThrow(/templates/);
	});
});

describe("mdsvex's math, passed through", () => {
	const page = dedent`
		\`\`\`math
		x^2
		\`\`\`
	`;

	it('is off by default: a math fence stays a code block', async () => {
		const code = await render({}, page);
		expect(code).not.toContain('<math');
		expect(code).toContain('x^2');
	});

	it('a renderer function renders a math fence', async () => {
		const code = await render({ math: (latex) => `<span class="m">${latex}</span>` }, page);
		expect(code).toContain('<span class="m">x^2</span>');
	});

	it('mdsvex math options load the renderer they name', async () => {
		const code = await render({ math: { renderer: 'temml' } }, page);
		expect(code).toContain('<math');
		expect(() => compile(code, { generate: 'server', filename: 'a.svelte' })).not.toThrow();
	});
});

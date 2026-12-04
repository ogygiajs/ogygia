// md() strings, code() snippets and the link collector, against the markdown pipeline they share.
import { describe, expect, it } from 'vitest';
import { render_markdown } from '../src/markdown/render-md.ts';
import { render_snippet } from '../src/markdown/snippet.ts';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { dedent } from '@ogygia/core/plugin/utils';
import { compiled } from './_compile.ts';

const METADATA_RE = /export const metadata = (\{.*?\});/s;

describe('md(): a markdown string rendered at build time', () => {
	it('renders static prose to html', async () => {
		const html = await render_markdown(null, 'Hello *there*.');
		expect(html).toContain('<strong>there</strong>');
	});

	it('content that compiles to something dynamic is a build error', async () => {
		await expect(
			render_markdown(
				null,
				dedent`
			<script>let a = 1;</script>

			Hi.
		`
			)
		).rejects.toMatchObject({
			code: 'content_md_dynamic'
		});
	});
});

describe('code(): a snippet rendered at build time', () => {
	it('renders the same code html as the same fence in a markdown document, but for its code id', async () => {
		const snippet = await render_snippet(null, 'let a = 1;', 'js', 'file="a.js"', {
			file: '/app/src/x.ts',
			line: 1,
			column: 0
		});
		const fence = await render_markdown(
			null,
			dedent`
				\`\`\`js file="a.js"
				let a = 1;
				\`\`\`
			`
		);
		expect(snippet.html).toContain('data-file="a.js"');
		expect(fence.replace(/ id="code-[^"]*"/, '')).toBe(snippet.html);
	});
});

describe('metadata.links', () => {
	it('collects every markdown link, whatever it points at; raw <a> html is not a link', async () => {
		const out = await compiled(ogygiaPreprocess(), {
			filename: '/x/links.md',
			content: dedent`
				[a](https://example.com) [b](/docs/a) [c](#here) [d](mailto:a@example.com)

				<a href="/docs/raw">raw</a>
			`
		});
		const m = METADATA_RE.exec(out);
		const links = (JSON.parse(m![1]!) as { links: { href: string }[] }).links;
		expect(links.map((l) => l.href)).toEqual([
			'https://example.com',
			'/docs/a',
			'#here',
			'mailto:a@example.com'
		]);
	});
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { highlight } from '../src/markdown/highlight.ts';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { compiled } from './_compile.ts';

const CODE = 'let a = 1;';

const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
afterEach(() => warn.mockClear());
const warned = () =>
	warn.mock.calls
		.map((c) => c.join(' '))
		.filter((s) => s.includes('content_markdown_warning') && s.includes('twoslash'));

describe('a twoslash fence in a language no checker reads', () => {
	const cases: ReadonlyArray<[string, string, NonNullable<object>]> = [
		['bash', 'bash', { twoslash: true }],
		['css', 'css', { twoslash: { svelte: true } }],
		['svelte without { svelte: true }', 'svelte', { twoslash: true }],
		['a language no highlighter has', 'nope', { twoslash: true }],
		['ts with twoslash off', 'ts', {}]
	];
	for (const [name, lang, options] of cases) {
		it(`${name}: renders plain, with a coded warning that names highlight()'s highlight.twoslash`, async () => {
			const html = await highlight(CODE, lang, { highlight: options }, 'twoslash');
			expect(html).toContain('<pre');
			expect(html).not.toContain('twoslash-hover');
			expect(warned()).toHaveLength(1);
			expect(warned()[0]).toContain("highlight()'s highlight.twoslash");
		}, 60_000);
	}

	it('in a markdown page: renders plain, with a coded warning that names markdown.highlight.twoslash', async () => {
		const code = await compiled(ogygiaPreprocess({ highlight: { twoslash: true } }), {
			content: `${dedent`
				\`\`\`bash twoslash
				${CODE}
				\`\`\`
			`}\n`,
			filename: `/x/unchecked-${Date.now()}.md`
		});
		expect(code).not.toContain('twoslash-hover');
		expect(warned()).toHaveLength(1);
		expect(warned()[0]).toContain('markdown.highlight.twoslash has no checker for bash');
	}, 60_000);

	it('a language with a checker keeps it, with no warning', async () => {
		const html = await highlight(CODE, 'ts', { highlight: { twoslash: true } }, 'twoslash');
		expect(html).toContain('twoslash-hover');
		expect(warned()).toEqual([]);
	}, 60_000);
});

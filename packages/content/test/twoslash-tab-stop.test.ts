import { describe, expect, it } from 'vitest';
import { compile } from 'svelte/compiler';
import { create_highlight, load_default_languages } from 'mdsvex/highlight';
import { dedent } from '@ogygia/core/plugin/utils';
import { highlight } from '../src/markdown/highlight.ts';
import { ogygiaPreprocess } from '../src/markdown/index.ts';

const TAB_STOP = /<pre[^>]*tabindex="0"/g;

describe('a twoslash block keeps its tab stop', () => {
	it('from highlight()', async () => {
		const html = await highlight('let a = 1;', 'ts', { highlight: { twoslash: true } }, 'twoslash');
		expect(html).toContain('twoslash-hover');
		expect(html.match(TAB_STOP)).toHaveLength(1);
	}, 60_000);

	it('in a page, which compiles with no warning about it', async () => {
		const out = await ogygiaPreprocess({ highlight: { twoslash: true } }).markup!({
			content: dedent`
				\`\`\`ts twoslash
				let a = 1;
				\`\`\`
			`,
			filename: `/x/twoslash-${Date.now()}.md`
		});
		const code = (out as { code: string }).code;
		expect(code).toContain('twoslash-hover');
		expect(code.match(TAB_STOP)).toHaveLength(1);
		const { warnings } = compile(code, { generate: 'server' });
		expect(warnings.map((w) => w.code)).toEqual([]);
	}, 60_000);

	it('from a twoslash map whose highlighter renders a plain block with no tab stop', async () => {
		const plain = create_highlight({ languages: await load_default_languages() });
		const twoslash = {
			typescript: (code: string) => {
				const b = plain.block(code, 'ts', '', {
					filename: undefined,
					unknown_language() {},
					warn() {}
				})!;
				return `<pre${b.attributes ?? ''}>${b.body}</pre>`;
			}
		};
		const html = await highlight('let a = 1;', 'ts', { highlight: { twoslash } }, 'twoslash');
		expect(html.match(TAB_STOP)).toHaveLength(1);
	});
});

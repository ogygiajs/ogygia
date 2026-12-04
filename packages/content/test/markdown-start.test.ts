// The markdown pipeline's lazy starts (#248): the highlighter is made on first use and kept. A
// start that fails (a language that failed to load) is not kept: the next render starts again. A
// compile that fails keeps nothing either. The real languages and mdsvex, each failing once.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { highlight } from '../src/markdown/highlight.ts';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { text_ranges } from '../src/markdown/text-ranges.ts';
import { dedent } from '@ogygia/core/plugin/utils';

const fail = vi.hoisted(() => ({
	highlighter: 0,
	compile: 0,
	highlighters: 0,
	sync_compile: 0,
	metadata_spacing: 0
}));

vi.mock('mdsvex/highlight', async (importOriginal) => {
	const real = await importOriginal<typeof import('mdsvex/highlight')>();
	return {
		...real,
		load_default_languages: () => {
			fail.highlighters++;
			if (fail.highlighter > 0) {
				fail.highlighter--;
				return Promise.reject(new Error('a grammar failed to load'));
			}
			return real.load_default_languages();
		}
	};
});

vi.mock('mdsvex/compile', async (importOriginal) => {
	const real = await importOriginal<typeof import('mdsvex/compile')>();
	return {
		...real,
		compile_inputs: (...args: Parameters<typeof real.compile_inputs>) => {
			if (fail.sync_compile > 0) {
				fail.sync_compile--;
				throw new Error('a plugin failed');
			}
			return real.compile_inputs(...args);
		},
		CompilerSession: class extends real.CompilerSession {
			override render(...args: Parameters<InstanceType<typeof real.CompilerSession>['render']>) {
				if (fail.compile > 0) {
					fail.compile--;
					throw new Error('a plugin failed');
				}
				const out = super.render(...args);
				if (fail.metadata_spacing > 0) {
					fail.metadata_spacing--;
					return {
						...out,
						code: out.code.replace('export const metadata = ', 'export const metadata= ')
					};
				}
				return out;
			}
		}
	};
});

beforeEach(() => {
	Object.assign(fail, {
		highlighter: 0,
		compile: 0,
		highlighters: 0,
		sync_compile: 0,
		metadata_spacing: 0
	});
});

describe('the highlighter never keeps a failed start (#248)', () => {
	const opts = { highlight: { default_language: 'css' } };

	it('the first start fails: the next highlight starts it again', async () => {
		fail.highlighter = 1;
		await expect(highlight('let a = 1;', 'js', opts)).rejects.toThrow('a grammar failed to load');
		const html = await highlight('let a = 1;', 'js', opts);
		expect(html).toContain('<pre');
		expect(fail.highlighters).toBe(2);
	});

	it('once started it is kept: highlights while it starts share the one start', async () => {
		const langs = { highlight: { default_language: 'json' } };
		await Promise.all([highlight('1', 'js', langs), highlight('2', 'json', langs)]);
		await highlight('3', 'js', langs);
		expect(fail.highlighters).toBe(1);
	});
});

describe('the markdown preprocessor never keeps a failed compile (#248)', () => {
	it('mdsvex fails once: the build error is coded, and the next compile of the page renders', async () => {
		fail.compile = 1;
		const pp = ogygiaPreprocess();
		const nonce = `${Date.now()}-${Math.random()}`;
		const page = {
			content: dedent`
			# Hello

			The first page, ${nonce}.
		`,
			filename: '/x/first.md'
		};
		await expect(pp.markup!(page)).rejects.toMatchObject({
			code: 'content_markdown_compile_failed',
			message: expect.stringContaining('a plugin failed')
		});
		const out = (await pp.markup!(page)) as { code: string };
		expect(out.code).toContain(`<p>The first page, ${nonce}.</p>`);
	});

	it('mdsvex writes the frontmatter in a form not read back: the build fails coded, never with two metadata exports', async () => {
		fail.metadata_spacing = 1;
		const pp = ogygiaPreprocess();
		await expect(
			pp.markup!({
				content: dedent`
					---
					title: A
					---

					# Hi
				`,
				filename: `/x/meta-${Date.now()}.md`
			})
		).rejects.toMatchObject({ code: 'content_markdown_metadata_unread' });
	});
});

describe('the macro check’s text ranges', () => {
	it('a page mdsvex refuses fails coded, naming the page, and keeps nothing: the next read has its ranges', () => {
		const page = dedent`
			\`\`\`js
			let a = 1;
			\`\`\`
		`;
		fail.sync_compile = 1;
		expect(() => text_ranges(page, '/x/a.md')).toThrow(
			expect.objectContaining({
				code: 'content_markdown_compile_failed',
				message: expect.stringContaining(
					'/x/a.md:1:0: the markdown does not compile: a plugin failed'
				)
			})
		);
		expect(text_ranges(page, '/x/a.md')).toHaveLength(1);
	});
});

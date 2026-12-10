import { describe, expect, it, vi } from 'vitest';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { highlight } from '../src/markdown/highlight.ts';
import { render_snippet } from '../src/markdown/snippet.ts';
import { HIGHLIGHT_SETTING_KEYS, mdsvex_names } from '../src/markdown/options.ts';

const failed = (code: string, says: string) =>
	expect.objectContaining({ code, message: expect.stringContaining(says) });

describe('a markdown option the config does not offer fails the build', () => {
	it('a snake_case spelling of an offered option names the camelCase one', () => {
		const unknown = (camel: string) => failed('content_markdown_option_unknown', `\`${camel}\``);
		// @ts-expect-error -- parse_plugins is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ parse_plugins: [] })).toThrow(unknown('parsePlugins'));
		// @ts-expect-error -- default_template is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ default_template: '' })).toThrow(unknown('defaultTemplate'));
		// @ts-expect-error -- select_template is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ select_template: '' })).toThrow(unknown('selectTemplate'));
		// @ts-expect-error -- heading_ids is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ heading_ids: true })).toThrow(unknown('headingIds'));
		// @ts-expect-error -- heading_anchors is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ heading_anchors: true })).toThrow(unknown('headingAnchors'));
		// @ts-expect-error -- code_ids is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ code_ids: true })).toThrow(unknown('codeIds'));
		// @ts-expect-error -- wrapper_class is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ wrapper_class: false })).toThrow(unknown('wrapperClass'));
	});

	it('an mdsvex 1.x option it does not offer is unknown', () => {
		const unknown = (key: string) =>
			failed('content_markdown_option_unknown', `markdown.${key} is not`);
		// @ts-expect-error -- components is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ components: {} })).toThrow(unknown('components'));
		// @ts-expect-error -- directives is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ directives: {} })).toThrow(unknown('directives'));
		// @ts-expect-error -- footnotes is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ footnotes: true })).toThrow(unknown('footnotes'));
		// @ts-expect-error -- import_images is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ import_images: true })).toThrow(unknown('import_images'));
		// @ts-expect-error -- importImages is mdsvex's own option, camelCased, passed to see it refused
		expect(() => ogygiaPreprocess({ importImages: true })).toThrow(unknown('importImages'));
		// @ts-expect-error -- links is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ links: {} })).toThrow(unknown('links'));
		// @ts-expect-error -- smart_punctuation is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ smart_punctuation: true })).toThrow(
			unknown('smart_punctuation')
		);
		// @ts-expect-error -- snippets is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ snippets: {} })).toThrow(unknown('snippets'));
		// @ts-expect-error -- sources is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ sources: {} })).toThrow(unknown('sources'));
		// @ts-expect-error -- plugins is mdsvex's own option, passed to see it refused
		expect(() => ogygiaPreprocess({ plugins: [] })).toThrow(unknown('plugins'));
	});

	it('any other key is unknown, and the message lists the options', () => {
		// @ts-expect-error -- headingID is no option, passed to see it refused
		expect(() => ogygiaPreprocess({ headingID: true })).toThrow(
			failed('content_markdown_option_unknown', 'parsePlugins')
		);
	});

	it('an unknown key in `code` names the camelCase one', () => {
		// @ts-expect-error -- cache_salt is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ code: { cache_salt: 'x' } })).toThrow(
			failed('content_markdown_option_unknown', '`cacheSalt`')
		);
	});

	it('highlight() refuses an unknown option, as the markdown config does', async () => {
		// @ts-expect-error -- wrapper_class is the snake_case spelling, passed to see it refused
		await expect(highlight('x', 'js', { wrapper_class: false })).rejects.toMatchObject({
			code: 'content_markdown_option_unknown',
			message: expect.stringContaining('`wrapperClass`')
		});
	});

	it('an og.code snippet refuses an option, as a markdown page does', async () => {
		const at = { file: '/app/src/x.ts', line: 1, column: 0 };
		// @ts-expect-error -- heading_ids is the snake_case spelling, passed to see it refused
		const snake = render_snippet({ heading_ids: true }, 'x', 'js', '', at);
		await expect(snake).rejects.toMatchObject({
			code: 'content_markdown_option_unknown',
			message: expect.stringContaining('`headingIds`')
		});
		// @ts-expect-error -- cache_salt is the snake_case spelling, passed to see it refused
		const nested = render_snippet({ code: { cache_salt: 'x' } }, 'x', 'js', '', at);
		await expect(nested).rejects.toMatchObject({
			code: 'content_markdown_option_unknown',
			message: expect.stringContaining('`cacheSalt`')
		});
		// @ts-expect-error -- layout is a removed option, passed to see it refused
		const removed = render_snippet({ layout: {} }, 'x', 'js', '', at);
		await expect(removed).rejects.toMatchObject({ code: 'content_markdown_option_removed' });
	});

	it('a snake_case key in `highlight` names the camelCase one', () => {
		const unknown = (key: string, camel: string) =>
			failed(
				'content_markdown_option_unknown',
				`markdown.highlight.${key} is not a markdown option. Write \`${camel}\``
			);
		// @ts-expect-error -- line_numbers is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ highlight: { line_numbers: true } })).toThrow(
			unknown('line_numbers', 'lineNumbers')
		);
		// @ts-expect-error -- default_language is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ highlight: { default_language: 'ts' } })).toThrow(
			unknown('default_language', 'defaultLanguage')
		);
		// @ts-expect-error -- on_unknown_language is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ highlight: { on_unknown_language: 'plain' } })).toThrow(
			unknown('on_unknown_language', 'onUnknownLanguage')
		);
		// @ts-expect-error -- parse_meta is the snake_case spelling, passed to see it refused
		expect(() => ogygiaPreprocess({ highlight: { parse_meta: undefined } })).toThrow(
			unknown('parse_meta', 'parseMeta')
		);
	});

	it('a Shiki option in `highlight` fails as removed', () => {
		// @ts-expect-error -- themes is a removed Shiki option, passed to see it refused
		expect(() => ogygiaPreprocess({ highlight: { themes: {} } })).toThrow(
			failed('content_markdown_option_removed', 'markdown.highlight.themes')
		);
	});

	it('any other key in `highlight` is unknown, and the message lists its keys', () => {
		// @ts-expect-error -- lineNumber is no highlight option, passed to see it refused
		expect(() => ogygiaPreprocess({ highlight: { lineNumber: true } })).toThrow(
			failed('content_markdown_option_unknown', '`lineNumbers`')
		);
	});

	it('the camelCase `highlight` keys reach mdsvex', async () => {
		const parseMeta = vi.fn();
		const numbered = await highlight('const x = 1;', 'js', {
			highlight: { lineNumbers: true, parseMeta }
		});
		expect(numbered).toContain('class="ln"');
		expect(parseMeta).toHaveBeenCalled();
		await expect(
			highlight('x', 'no-such-language', { highlight: { onUnknownLanguage: 'throw' } })
		).rejects.toMatchObject({ code: 'content_markdown_compile_failed' });
	});

	it('every offered option is taken', () => {
		expect(() =>
			ogygiaPreprocess({
				headingIds: true,
				headings: true,
				overrides: false,
				containers: true,
				tabs: true,
				headingAnchors: true,
				codeIds: true,
				parsePlugins: [],
				templates: undefined,
				defaultTemplate: undefined,
				selectTemplate: undefined,
				math: false,
				code: { meta: undefined, variants: undefined, cacheSalt: '' },
				extensions: ['.md'],
				region: false,
				wrapperClass: false,
				highlight: {
					languages: {},
					defaultLanguage: 'ts',
					onUnknownLanguage: 'plain',
					lineNumbers: false,
					annotations: false,
					render: {},
					parseMeta: undefined,
					twoslash: false
				}
			})
		).not.toThrow();
	});
});

describe('the highlight settings reach mdsvex under its names', () => {
	it('every offered setting has its snake_case name, and an unset one is left out', () => {
		const parseMeta = () => ({});
		const named = mdsvex_names({
			languages: {},
			defaultLanguage: 'ts',
			onUnknownLanguage: 'plain',
			lineNumbers: true,
			annotations: false,
			render: {},
			parseMeta,
			twoslash: false
		});
		expect(Object.keys(named)).toHaveLength(HIGHLIGHT_SETTING_KEYS.size);
		expect(named).toEqual({
			languages: {},
			default_language: 'ts',
			on_unknown_language: 'plain',
			line_numbers: true,
			annotations: false,
			render: {},
			parse_meta: parseMeta,
			twoslash: false
		});
		expect(mdsvex_names({ lineNumbers: undefined })).toEqual({});
	});
});

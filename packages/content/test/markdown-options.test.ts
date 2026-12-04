import { describe, expect, it, vi } from 'vitest';
import { ogygiaPreprocess } from '../src/markdown/index.ts';
import { highlight } from '../src/markdown/highlight.ts';
import { render_snippet } from '../src/markdown/snippet.ts';
import { HIGHLIGHT_SETTING_KEYS, mdsvex_names } from '../src/markdown/options.ts';

const refused = (options: object, code: string, says: string) =>
	expect(() => ogygiaPreprocess(options)).toThrow(
		expect.objectContaining({ code, message: expect.stringContaining(says) })
	);

describe('a markdown option the config does not offer fails the build', () => {
	it('a snake_case spelling of an offered option names the camelCase one', () => {
		for (const [key, camel] of [
			['parse_plugins', 'parsePlugins'],
			['default_template', 'defaultTemplate'],
			['select_template', 'selectTemplate'],
			['heading_ids', 'headingIds'],
			['heading_anchors', 'headingAnchors'],
			['code_ids', 'codeIds'],
			['wrapper_class', 'wrapperClass']
		])
			refused({ [key]: undefined }, 'content_markdown_option_unknown', `\`${camel}\``);
	});

	it('an mdsvex 1.x option it does not offer is unknown', () => {
		for (const key of [
			'components',
			'directives',
			'footnotes',
			'import_images',
			'importImages',
			'links',
			'smart_punctuation',
			'snippets',
			'sources',
			'plugins'
		])
			refused({ [key]: undefined }, 'content_markdown_option_unknown', `markdown.${key} is not`);
	});

	it('any other key is unknown, and the message lists the options', () => {
		refused({ headingID: true }, 'content_markdown_option_unknown', 'parsePlugins');
	});

	it('an unknown key in `code` names the camelCase one', () => {
		refused({ code: { cache_salt: 'x' } }, 'content_markdown_option_unknown', '`cacheSalt`');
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
		for (const [key, camel] of [
			['line_numbers', 'lineNumbers'],
			['default_language', 'defaultLanguage'],
			['on_unknown_language', 'onUnknownLanguage'],
			['parse_meta', 'parseMeta']
		])
			refused(
				{ highlight: { [key]: undefined } },
				'content_markdown_option_unknown',
				`markdown.highlight.${key} is not a markdown option. Write \`${camel}\``
			);
	});

	it('a Shiki option in `highlight` fails as removed', () => {
		refused(
			{ highlight: { themes: {} } },
			'content_markdown_option_removed',
			'markdown.highlight.themes'
		);
	});

	it('any other key in `highlight` is unknown, and the message lists its keys', () => {
		refused(
			{ highlight: { lineNumber: true } },
			'content_markdown_option_unknown',
			'`lineNumbers`'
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

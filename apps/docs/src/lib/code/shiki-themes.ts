/**
 * Shiki themes for the docs site, "Underwater": you read code as if through sea water.
 * The base is sea-glass (never white), the reef gives the colors (coral keywords and tags,
 * sand strings, kelp types, shell-pink numbers) and comments sink into the deep.
 */
import type { ThemeRegistrationResolved } from 'shiki';

/** Bump when palette changes so the highlighter singleton reloads in vite HMR. */
export const THEME_REV = 6;

type Palette = {
	bg: string;
	/** plain code: identifiers, variables */
	base: string;
	/** function names and calls */
	fn: string;
	/** keywords, storage, operators-as-words, tags */
	coral: string;
	/** strings */
	sand: string;
	/** types, classes, components */
	kelp: string;
	/** numbers, booleans, constants */
	shell: string;
	/** attributes and properties */
	attr: string;
	/** punctuation */
	punct: string;
	/** comments */
	deep: string;
	/** inserted and deleted lines in diffs */
	added: string;
	removed: string;
};

const DARK: Palette = {
	bg: '#0d110f',
	base: '#9fb8ae',
	fn: '#b9d0c6',
	coral: '#e8876f',
	sand: '#d8b77a',
	kelp: '#a7b36b',
	shell: '#e3a3b0',
	attr: '#86a39a',
	punct: '#6b877c',
	deep: '#6c8a7e',
	added: '#7fd6a8',
	removed: '#e8876f'
};

const LIGHT: Palette = {
	bg: '#f3f4ef',
	base: '#28453b',
	fn: '#1c3a30',
	coral: '#b5442c',
	sand: '#8a5f12',
	kelp: '#5f6a1c',
	shell: '#a33d58',
	attr: '#3f6457',
	punct: '#566f64',
	deep: '#576f64',
	added: '#0e734a',
	removed: '#b5442c'
};

function token_colors(p: Palette): ThemeRegistrationResolved['settings'] {
	return [
		{
			scope: ['comment', 'punctuation.definition.comment', 'string.comment'],
			settings: { foreground: p.deep, fontStyle: 'italic' }
		},
		{
			scope: [
				'keyword',
				'storage',
				'storage.type',
				'storage.modifier',
				'keyword.control',
				'keyword.operator.new',
				'keyword.operator.expression',
				'keyword.operator.logical',
				'keyword.operator.word',
				'variable.language.this',
				'support.type.primitive'
			],
			settings: { foreground: p.coral }
		},
		{
			scope: [
				'entity.name.tag',
				'meta.tag.sgml',
				'keyword.control.svelte',
				'punctuation.definition.keyword.svelte'
			],
			settings: { foreground: p.coral }
		},
		{
			scope: [
				'string',
				'string.quoted',
				'string.template',
				'punctuation.definition.string',
				'markup.inline.raw'
			],
			settings: { foreground: p.sand }
		},
		{
			scope: [
				'constant.character.escape',
				'string.regexp',
				'constant.other.character-class.regexp'
			],
			settings: { foreground: p.shell }
		},
		{
			scope: [
				'entity.name.type',
				'entity.name.class',
				'entity.other.inherited-class',
				'support.type',
				'support.class',
				'support.class.component',
				'support.class.component.svelte',
				'meta.type.annotation entity.name.type',
				'entity.name.type.module'
			],
			settings: { foreground: p.kelp, fontStyle: 'italic' }
		},
		{
			scope: ['support.class.component', 'support.class.component.svelte'],
			settings: { fontStyle: '' }
		},
		{
			scope: [
				'constant.numeric',
				'constant.language',
				'constant.language.boolean',
				'variable.other.constant.property',
				'support.constant'
			],
			settings: { foreground: p.shell }
		},
		{
			scope: [
				'entity.name.function',
				'support.function',
				'meta.function-call entity.name.function',
				'variable.function'
			],
			settings: { foreground: p.fn }
		},
		{
			scope: [
				'entity.other.attribute-name',
				'meta.object-literal.key',
				'support.type.property-name',
				'variable.other.property',
				'variable.other.object.property',
				'support.variable.property',
				'meta.property-name'
			],
			settings: { foreground: p.attr }
		},
		{
			scope: ['variable', 'variable.other', 'variable.parameter', 'meta.definition.variable'],
			settings: { foreground: p.base }
		},
		{
			scope: [
				'punctuation',
				'meta.brace',
				'keyword.operator',
				'punctuation.definition.tag',
				'punctuation.separator',
				'punctuation.terminator',
				'meta.embedded punctuation.section'
			],
			settings: { foreground: p.punct }
		},
		{
			scope: ['punctuation.definition.string', 'punctuation.definition.template-expression'],
			settings: { foreground: p.sand }
		},
		{
			scope: ['support.type.property-name.css', 'support.type.property-name.json'],
			settings: { foreground: p.attr }
		},
		{
			scope: ['support.constant.property-value.css', 'keyword.other.unit'],
			settings: { foreground: p.shell }
		},
		{
			scope: [
				'entity.other.attribute-name.class.css',
				'entity.other.attribute-name.id.css',
				'entity.other.attribute-name.pseudo-class.css'
			],
			settings: { foreground: p.kelp }
		},
		{
			scope: ['markup.heading', 'entity.name.section'],
			settings: { foreground: p.coral, fontStyle: 'bold' }
		},
		{ scope: ['markup.bold'], settings: { fontStyle: 'bold' } },
		{ scope: ['markup.italic'], settings: { fontStyle: 'italic' } },
		{ scope: ['markup.underline.link', 'string.other.link'], settings: { foreground: p.sand } },
		{
			scope: ['markup.inserted', 'punctuation.definition.inserted'],
			settings: { foreground: p.added }
		},
		{
			scope: ['markup.deleted', 'punctuation.definition.deleted'],
			settings: { foreground: p.removed }
		},
		{
			scope: ['variable.parameter.function.language.special', 'variable.other.readwrite.alias'],
			settings: { foreground: p.base }
		},
		{
			scope: ['entity.name.function.shell', 'support.function.builtin.shell'],
			settings: { foreground: p.fn }
		},
		{
			scope: ['variable.other.normal.shell', 'punctuation.definition.variable.shell'],
			settings: { foreground: p.shell }
		}
	];
}

function make_theme(
	name: string,
	displayName: string,
	type: 'dark' | 'light',
	p: Palette
): ThemeRegistrationResolved {
	return {
		name,
		displayName,
		type,
		bg: p.bg,
		fg: p.base,
		colors: { 'editor.background': p.bg, 'editor.foreground': p.base },
		tokenColors: token_colors(p),
		settings: [{ settings: { foreground: p.base, background: p.bg } }, ...token_colors(p)]
	} as ThemeRegistrationResolved;
}

export async function load_ogygia_themes() {
	return {
		dark: make_theme('ogygia-dark', 'Ogygia Dark', 'dark', DARK),
		light: make_theme('ogygia-light', 'Ogygia Light', 'light', LIGHT)
	};
}

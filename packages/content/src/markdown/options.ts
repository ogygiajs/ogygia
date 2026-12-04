import { OgygiaError } from '../messages/build.ts';
import type { CodeOptions, MarkdownOptions } from './index.ts';
import type { HighlightSettings, MarkdownHighlightOptions } from './highlight.ts';

const COLORS = 'Colors come from a stylesheet: the ogygia theme, or your own `--twp-*` colors.';
const PARSE_PLUGINS = 'Use `parsePlugins`, mdsvex 1.x parse plugins.';

const REMOVED: ReadonlyMap<string, string> = new Map([
	['themes', COLORS],
	['defaultColor', COLORS],
	['transformers', 'Use `highlight.annotations`, mdsvex’s annotation plugins.'],
	['remark', PARSE_PLUGINS],
	['rehype', PARSE_PLUGINS],
	[
		'layout',
		'Use `templates`, mdsvex 1.x templates, picked with `defaultTemplate` or `selectTemplate`.'
	],
	[
		'langs',
		'Every language mdsvex’s highlighter has is loaded; add one, or a name for one, with `highlight.languages`.'
	]
]);

const MARKDOWN_OPTIONS: Readonly<Record<keyof MarkdownOptions, true>> = {
	headingIds: true,
	headings: true,
	overrides: true,
	containers: true,
	tabs: true,
	headingAnchors: true,
	codeIds: true,
	parsePlugins: true,
	templates: true,
	defaultTemplate: true,
	selectTemplate: true,
	math: true,
	code: true,
	extensions: true,
	region: true,
	wrapperClass: true,
	highlight: true
};
const CODE_OPTIONS: Readonly<Record<keyof CodeOptions, true>> = {
	meta: true,
	variants: true,
	cacheSalt: true
};
const HIGHLIGHT_OPTIONS: Readonly<Record<keyof MarkdownHighlightOptions, true>> = {
	wrapperClass: true,
	highlight: true
};
const HIGHLIGHT_SETTINGS: Readonly<Record<keyof HighlightSettings, true>> = {
	languages: true,
	defaultLanguage: true,
	onUnknownLanguage: true,
	lineNumbers: true,
	annotations: true,
	render: true,
	parseMeta: true,
	twoslash: true
};

export const MARKDOWN_KEYS: ReadonlySet<string> = new Set(Object.keys(MARKDOWN_OPTIONS));
export const CODE_KEYS: ReadonlySet<string> = new Set(Object.keys(CODE_OPTIONS));
export const HIGHLIGHT_KEYS: ReadonlySet<string> = new Set(Object.keys(HIGHLIGHT_OPTIONS));
export const HIGHLIGHT_SETTING_KEYS: ReadonlySet<string> = new Set(Object.keys(HIGHLIGHT_SETTINGS));

const SNAKE_G = /_([a-z])/g;
const CAMEL_G = /[A-Z]/g;

/** Refuse a key `offered` does not hold: one mdsvex 0.x, remark, rehype, Shiki or an earlier ogygia
 *  took, a snake_case spelling, or any other, so a config that sets one fails loudly, not silently.
 *  @heisenbench linear in options */
export function refuse_options(
	options: object | null | undefined,
	where: string,
	offered: ReadonlySet<string>
): void {
	if (!options) return;
	for (const key of Object.keys(options)) {
		if (offered.has(key)) continue;
		const option = `${where}${key}`;
		const instead = REMOVED.get(key);
		if (instead !== undefined)
			throw new OgygiaError('content_markdown_option_removed', { option, instead });
		const camel = key.replace(SNAKE_G, (_, c: string) => c.toUpperCase());
		throw new OgygiaError('content_markdown_option_unknown', {
			option,
			instead: offered.has(camel)
				? `Write \`${camel}\`: the options are camelCase.`
				: `The options are ${[...offered].map((k) => `\`${k}\``).join(', ')}.`
		});
	}
}

type Snake<S extends string> = S extends `${infer C}${infer R}`
	? `${C extends Lowercase<C> ? C : `_${Lowercase<C>}`}${Snake<R>}`
	: S;

type SnakeKeys<T> = { [K in keyof T as Snake<K & string>]: T[K] };

/** The camelCase `markdown.highlight` settings under mdsvex's own snake_case names.
 *  @heisenbench linear in settings */
export function mdsvex_names<T extends object>(settings: T): SnakeKeys<T>;
export function mdsvex_names(settings: object): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(settings))
		out[k.replace(CAMEL_G, (c) => `_${c.toLowerCase()}`)] = v;
	return out;
}

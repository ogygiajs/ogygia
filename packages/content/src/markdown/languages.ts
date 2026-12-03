import type { LanguageFn, LanguageOptions, RenderOptions } from '@twinkleplop/core';

/** A twinkleplop language package: its tokenizer factory and its HTML highlighter factory. */
export type LanguageModule = {
	tokenize: (options?: LanguageOptions) => LanguageFn;
	language: (
		options?: LanguageOptions & {
			languages?: Record<string, LanguageFn>;
			front_matter?: LanguageFn;
		}
	) => (input: string, render?: RenderOptions) => string;
};

const NAMES: ReadonlySet<string> = new Set([
	'bash',
	'c',
	'cpp',
	'css',
	'diff',
	'dockerfile',
	'dotenv',
	'go',
	'graphql',
	'html',
	'http',
	'ini',
	'javascript',
	'json',
	'jsonc',
	'markdown',
	'powershell',
	'python',
	'rust',
	'shellsession',
	'sql',
	'svelte',
	'toml',
	'tsx',
	'typescript',
	'yaml'
]);

/** Every language the highlighter has, by its own name. */
export const LANGUAGES: readonly string[] = [...NAMES];

/** The other names a fence may give a language: each maps to one of {@link LANGUAGES}. */
export const ALIASES: ReadonlyMap<string, string> = new Map([
	['js', 'javascript'],
	['mjs', 'javascript'],
	['cjs', 'javascript'],
	['jsx', 'tsx'],
	['ts', 'typescript'],
	['mts', 'typescript'],
	['cts', 'typescript'],
	['sh', 'bash'],
	['shell', 'bash'],
	['zsh', 'bash'],
	['console', 'shellsession'],
	['shell-session', 'shellsession'],
	['ps', 'powershell'],
	['ps1', 'powershell'],
	['docker', 'dockerfile'],
	['gql', 'graphql'],
	['yml', 'yaml'],
	['md', 'markdown'],
	['env', 'dotenv'],
	['patch', 'diff'],
	['py', 'python'],
	['rs', 'rust'],
	['htm', 'html']
]);

/** The language a fence name means: its own name, an alias's language, or `undefined` (plain). */
export function canonical_language(name: string): string | undefined {
	const lower = name.toLowerCase();
	if (NAMES.has(lower)) return lower;
	return ALIASES.get(lower);
}

/** Load one language package (`undefined` for a name the highlighter does not have). */
export function load_language(name: string): Promise<LanguageModule> | undefined {
	if (!NAMES.has(name)) return undefined;
	return import(/* @vite-ignore */ `@twinkleplop/${name}`) as Promise<LanguageModule>;
}

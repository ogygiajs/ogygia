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

const LOADERS: ReadonlyMap<string, () => Promise<LanguageModule>> = new Map<
	string,
	() => Promise<LanguageModule>
>([
	['bash', () => import('@twinkleplop/bash')],
	['c', () => import('@twinkleplop/c')],
	['cpp', () => import('@twinkleplop/cpp')],
	['css', () => import('@twinkleplop/css')],
	['diff', () => import('@twinkleplop/diff')],
	['dockerfile', () => import('@twinkleplop/dockerfile')],
	['dotenv', () => import('@twinkleplop/dotenv')],
	['go', () => import('@twinkleplop/go')],
	['graphql', () => import('@twinkleplop/graphql')],
	['html', () => import('@twinkleplop/html')],
	['http', () => import('@twinkleplop/http')],
	['ini', () => import('@twinkleplop/ini')],
	['javascript', () => import('@twinkleplop/javascript')],
	['json', () => import('@twinkleplop/json')],
	['jsonc', () => import('@twinkleplop/jsonc')],
	['markdown', () => import('@twinkleplop/markdown')],
	['powershell', () => import('@twinkleplop/powershell')],
	['python', () => import('@twinkleplop/python')],
	['rust', () => import('@twinkleplop/rust')],
	['shellsession', () => import('@twinkleplop/shellsession')],
	['sql', () => import('@twinkleplop/sql')],
	['svelte', () => import('@twinkleplop/svelte')],
	['toml', () => import('@twinkleplop/toml')],
	['tsx', () => import('@twinkleplop/tsx')],
	['typescript', () => import('@twinkleplop/typescript')],
	['yaml', () => import('@twinkleplop/yaml')]
]);

/** Every language the highlighter has, by its own name. */
export const LANGUAGES: readonly string[] = [...LOADERS.keys()];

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
	if (LOADERS.has(lower)) return lower;
	return ALIASES.get(lower);
}

/** Load one language package (`undefined` for a name the highlighter does not have). */
export function load_language(name: string): Promise<LanguageModule> | undefined {
	return LOADERS.get(name)?.();
}

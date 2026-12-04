import type { Plugin } from 'vite';

type Group = { name?: string; markup?: unknown; script?: unknown; style?: unknown };

const SVELTE_CONFIG_PLUGIN = 'vite-plugin-svelte:config';

/**
 * The app's Svelte preprocessors as vite-plugin-svelte runs them before Svelte compiles a component,
 * their markup and script steps only (a style cannot read anything): `code` as Svelte will get it.
 * Read off vite-plugin-svelte's resolved options when first asked; with none configured, `code`.
 */
export function app_preprocess(
	plugins: readonly Plugin[]
): (code: string, filename: string) => Promise<string> {
	let groups: Group[] | undefined;
	return async (code, filename) => {
		if (groups === undefined) {
			const api = plugins.find((p) => p.name === SVELTE_CONFIG_PLUGIN)?.api as
				| { options?: { preprocess?: Group | Group[] } }
				| undefined;
			groups = [api?.options?.preprocess ?? []]
				.flat()
				.filter((g) => g.markup !== undefined || g.script !== undefined)
				.map((g) => ({ name: g.name, markup: g.markup, script: g.script }));
		}
		if (groups.length === 0) return code;
		const { preprocess } = await import('svelte/compiler');
		return (await preprocess(code, groups as Parameters<typeof preprocess>[1], { filename })).code;
	};
}

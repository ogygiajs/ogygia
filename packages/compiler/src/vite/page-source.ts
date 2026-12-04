import { preprocess, type PreprocessorGroup } from 'svelte/compiler';
import type { SvelteCompile } from './svelte-options.ts';

const as_is = async (_id: string, code: string): Promise<string> => code;

/** A component's source as the app's Svelte preprocessors leave its markup and script: what the
 *  page-reads plugin reads, so a read a preprocessor adds is seen. A style step only changes CSS,
 *  so it is not run. With no such preprocessor, or for a module that is not a component, `code`. */
export function page_source(
	svelte: SvelteCompile | null
): (id: string, code: string) => Promise<string> {
	const groups: PreprocessorGroup[] = [];
	for (const g of svelte?.preprocess === undefined ? [] : [svelte.preprocess].flat())
		if (g.markup || g.script) groups.push({ name: g.name, markup: g.markup, script: g.script });
	if (groups.length === 0) return as_is;
	const extensions = svelte?.extensions ?? ['.svelte'];
	const preprocessed = async (id: string, code: string): Promise<string> => {
		if (id.includes('?') || !is_component(id, extensions)) return code;
		return (await preprocess(code, groups, { filename: id })).code;
	};
	return preprocessed;
}

function is_component(id: string, extensions: readonly string[]): boolean {
	for (const e of extensions) if (id.endsWith(e)) return true;
	return false;
}

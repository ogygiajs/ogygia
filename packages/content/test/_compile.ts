import type { PreprocessorGroup } from 'svelte/compiler';

/** The code a markdown preprocessor compiles `page` to; a page it passes over fails the test. */
export async function compiled(
	pp: PreprocessorGroup,
	page: { content: string; filename: string }
): Promise<string> {
	const out = await pp.markup?.(page);
	if (!out) throw new Error(`the preprocessor passed over ${page.filename}`);
	return out.code;
}

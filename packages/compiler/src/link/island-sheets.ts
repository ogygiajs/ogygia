import path from 'node:path';
import { ISLAND_SHEETS_EXPORT } from '@ogygia/core/contract';

/** A chunk of a finished client bundle, as far as its CSS goes. */
export type SheetChunk = {
	type: string;
	code?: string;
	imports?: string[];
	dynamicImports?: string[];
	viteMetadata?: { importedCss?: Set<string> | string[] };
};

/**
 * The CSS files the island file `file` brings, each relative to it, sorted: those of its own chunk
 * and of every chunk it reaches by a static or a dynamic import. A bundler's preloader adds the CSS
 * of a dynamic import to the head when the import runs, so a file's load brings those too.
 */
export function island_sheets(
	bundle: Readonly<Record<string, SheetChunk>>,
	file: string
): string[] {
	const css = new Set<string>();
	const seen = new Set<string>([file]);
	const queue = [file];
	for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
		const chunk = bundle[at];
		if (chunk?.type !== 'chunk') continue;
		for (const c of chunk.viteMetadata?.importedCss ?? []) css.add(c);
		for (const imp of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])])
			if (!seen.has(imp)) {
				seen.add(imp);
				queue.push(imp);
			}
	}
	const dir = path.posix.dirname(file);
	const out: string[] = [];
	for (const c of [...css].sort()) {
		const rel = path.posix.relative(dir, c);
		out.push(rel.startsWith('../') ? rel : `./${rel}`);
	}
	return out;
}

/**
 * Give each island file in `islands` (file names in `bundle`) that brings CSS its list as the
 * `__og_css` export (`@ogygia/core/contract` `ISLAND_SHEETS_EXPORT`), added after its last line of
 * code, before the `//# sourceMappingURL` and `//# debugId` comments the bundler ended it with
 * (tools read those only at the end), so no mapped line moves and its source map stays true. The
 * runtime claims the head links with exactly these URLs for the regions that run the file (#3068).
 */
export function add_island_sheets(
	bundle: Record<string, SheetChunk>,
	islands: Iterable<string>
): void {
	for (const file of islands) {
		const chunk = bundle[file];
		if (chunk?.type !== 'chunk' || typeof chunk.code !== 'string') continue;
		const list = island_sheets(bundle, file);
		if (list.length === 0) continue;
		const lines = chunk.code.split('\n');
		let at = lines.length;
		while (at > 0 && (lines[at - 1] === '' || TRAILING_COMMENT_RE.test(lines[at - 1]))) at--;
		lines.splice(at, 0, `export const ${ISLAND_SHEETS_EXPORT} = ${JSON.stringify(list)};`);
		if (lines.at(-1) !== '') lines.push('');
		chunk.code = lines.join('\n');
	}
}

const TRAILING_COMMENT_RE = /^\/\/# (?:sourceMappingURL|debugId)=/;

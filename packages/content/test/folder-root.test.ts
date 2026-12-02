// A folder's ids start below its root: the directory the loader names, not the deepest directory its
// pages happen to share. One page, or pages all in one subfolder, keep the folders between the root
// and the page.
import { describe, expect, it } from 'vitest';
import { folder } from '../src/folder.ts';
import { rewrite_loaders } from '../src/macros/loaders.ts';
import type { GlobMap, Source } from '../src/source.ts';

const page = { metadata: { title: 'x' } };

/** Runs the expression `loader.folder(…)` rewrites to, with the glob answering `keys`. */
async function loaded(call: string, keys: string[]): Promise<string[]> {
	const { code } = rewrite_loaders(`export const src = ${call};`);
	const expr = code.slice(code.indexOf('export const src = ') + 19).replace(/;\s*$/, '');
	const glob = (): GlobMap => Object.fromEntries(keys.map((k) => [k, page]));
	// oxlint-disable-next-line typescript/no-implied-eval -- runs the rewrite's emitted expression as the app's module would, with the glob it names
	const src = new Function(
		'__og_folder',
		'__glob',
		`return ${expr.replace(/import\.meta\.glob\(/g, '__glob(')}`
	)(folder, glob) as Source<unknown>;
	return (await src.refs()).map((r) => r.id).sort();
}

describe('a folder with one page', () => {
	it('names the page by its own folder, below the root the loader names', async () => {
		expect(await loaded("import.meta.og.loader.folder('./x')", ['./x/01-a/+doc.svx'])).toEqual([
			'a'
		]);
	});

	it('names it the same as a plain folder() over the same glob', async () => {
		const src = folder({ '/x/01-a/+doc.svx': page });
		expect((await src.refs()).map((r) => r.id)).toEqual(['a']);
	});
});

describe('a folder whose pages all sit in one subfolder', () => {
	it('keeps that subfolder in their ids', async () => {
		expect(
			await loaded("import.meta.og.loader.folder('./x')", [
				'./x/00-sub/01-a/+doc.svx',
				'./x/00-sub/02-b/+doc.svx'
			])
		).toEqual(['sub/a', 'sub/b']);
	});
});

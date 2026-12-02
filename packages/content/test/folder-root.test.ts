// A folder's ids start below its root: the directory the loader names, not the deepest directory its
// pages happen to share. One page, or pages all in one subfolder, keep the folders between the root
// and the page.
import { describe, expect, it, vi } from 'vitest';
import { dedent } from '@ogygia/core/plugin/utils';
import { folder } from '../src/folder.ts';
import { rewrite_loaders } from '../src/macros/loaders.ts';
import { stamp_folder_roots } from '../src/vite/folder-roots.ts';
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
});

/** Runs a hand-written `folder(import.meta.glob(…))` module as the content plugin builds it. */
async function hand_written(glob: string, keys: string[]): Promise<string[]> {
	const src = `${dedent`
		import { folder } from '@ogygia/content';
		export const src = folder(import.meta.glob(${JSON.stringify(glob)}));
	`}\n`;
	const code = stamp_folder_roots(src, '/app/src/lib/docs.server.ts') ?? src;
	const expr = code
		.slice(code.indexOf('export const src = ') + 19)
		.replace(/;\s*$/, '')
		.replace(/\bfolder\(/, '__og_folder(');
	const glob_fn = (): GlobMap => Object.fromEntries(keys.map((k) => [k, page]));
	// oxlint-disable-next-line typescript/no-implied-eval -- runs the module's expression as the app would, with the glob it names
	const made = new Function(
		'__og_folder',
		'__glob',
		`return ${expr.replace(/import\.meta\.glob\(/g, '__glob(')}`
	)(folder, glob_fn) as Source<unknown>;
	return (await made.refs()).map((r) => r.id).sort();
}

describe('a hand-written folder(import.meta.glob(…))', () => {
	it('takes its ids below the glob’s static base, as loader.folder does', async () => {
		const keys = ['./x/00-sub/01-a/+doc.svx', './x/00-sub/02-b/+doc.svx'];
		expect(await hand_written('./x/**/+doc.svx', keys)).toEqual(['sub/a', 'sub/b']);
		expect(await hand_written('./x/**/+doc.svx', ['./x/01-a/+doc.svx'])).toEqual(['a']);
	});

	it('keeps every id when a page is added elsewhere', async () => {
		const keys = ['./x/00-sub/01-a/+doc.svx', './x/01-other/+doc.svx'];
		expect(await hand_written('./x/**/+doc.svx', keys)).toEqual(['other', 'sub/a']);
	});

	it('a folder() over a map with no glob root says it guesses its root', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const map = { '/q/00-sub/01-a/+doc.svx': page, '/q/00-sub/02-b/+doc.svx': page };
		folder(map);
		folder(map);
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('content_folder_root_unknown'))
		).toHaveLength(1);
		warn.mockRestore();
	});

	it('globs with different fixed folders are not stamped with the first one', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const src = `${dedent`
			import { folder } from '@ogygia/content';
			export const src = folder(import.meta.glob(['./a/**/+doc.svx', './b/**/+doc.svx']));
		`}\n`;
		expect(stamp_folder_roots(src, '/app/src/lib/docs.server.ts')).toBeNull();
		vi.restoreAllMocks();
	});

	it('an alias glob is not stamped: Vite keys it by another path', async () => {
		const src = `${dedent`
			import { folder } from '@ogygia/content';
			export const src = folder(import.meta.glob('@/docs/**/+doc.svx'));
		`}\n`;
		expect(stamp_folder_roots(src, '/app/src/lib/docs.server.ts')).toBeNull();
	});

	it('a key outside the stamped root fails with a coded error, not a cut id', () => {
		const mark = { [Symbol.for('ogygia.content.folder-glob')]: { root: './a/' } };
		expect(() => folder({ './a/x/+doc.svx': page, './b/y/+doc.svx': page }, mark)).toThrow(
			/content_folder_key_outside_root/
		);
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

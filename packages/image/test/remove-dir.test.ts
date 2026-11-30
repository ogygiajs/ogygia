// A cleanup never deletes what a test did not make. The folder delete itself is mocked, so a helper
// that let one of these through would show it here and delete nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { remove_dir } from './remove-dir.ts';

const PACKAGE = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const REPO = path.resolve(PACKAGE, '../..');
const TEMP = fs.realpathSync(os.tmpdir());
const deleted: string[] = [];

beforeEach(() => {
	deleted.length = 0;
	vi.spyOn(fs, 'rmSync').mockImplementation((at) => void deleted.push(String(at)));
	fs.rmSync('mocked', { recursive: true });
	if (deleted.pop() !== 'mocked') throw new Error('the delete is not mocked');
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

for (const at of [
	'',
	'.',
	path.dirname(''),
	'..',
	'node_modules/.ogygia/image/runs/a',
	'/',
	os.homedir(),
	REPO,
	path.dirname(REPO),
	PACKAGE,
	path.join(PACKAGE, 'src'),
	path.join(PACKAGE, 'node_modules/.ogygia/image/runs'),
	path.join(PACKAGE, 'node_modules/.ogygia/image/files'),
	path.join(PACKAGE, 'node_modules/.ogygia/image/runs/a/b'),
	`${PACKAGE}/node_modules/.ogygia/image/runs/..`,
	`${TEMP}/..`,
	`${TEMP}/a/../..`,
	TEMP
])
	test(`${JSON.stringify(at)} is refused, and nothing is deleted`, () => {
		expect(() => remove_dir(at)).toThrow('refused to delete');
		expect(deleted).toEqual([]);
	});

for (const at of [
	path.join(TEMP, 'og-image-x'),
	path.join(TEMP, 'og-image-x/y'),
	path.join(PACKAGE, 'node_modules/.ogygia/image/runs/a'),
	path.join(PACKAGE, 'e2e/app/node_modules/.cache/ogygia-image-e2e/node')
])
	test(`${path.relative(REPO, at)} is deleted`, () => {
		remove_dir(at);
		expect(deleted).toEqual([at]);
	});

test('a folder a link leads to outside the temporary folder is refused', () => {
	const link = path.join(fs.mkdtempSync(path.join(TEMP, 'og-image-link-')), 'out');
	fs.symlinkSync(PACKAGE, link);
	expect(() => remove_dir(path.join(link, 'src'))).toThrow('refused to delete');
	expect(deleted).toEqual([]);
});

test('a temporary folder that is, or holds, the repository lets nothing of it through', () => {
	for (const temp of [REPO, path.dirname(REPO), '/']) {
		vi.stubEnv('TMPDIR', temp);
		for (const at of [REPO, path.dirname(REPO), PACKAGE, path.join(PACKAGE, 'src')])
			expect(() => remove_dir(at)).toThrow('refused to delete');
	}
	expect(deleted).toEqual([]);
});

test('a working folder in the temporary folder, and what holds it, is refused', () => {
	const cwd = path.join(TEMP, 'og-image-cwd/app');
	vi.spyOn(process, 'cwd').mockReturnValue(cwd);
	for (const at of [cwd, path.dirname(cwd)])
		expect(() => remove_dir(at)).toThrow('refused to delete');
	expect(deleted).toEqual([]);
});

function sources(dir: string): string[] {
	return fs.readdirSync(path.join(PACKAGE, dir), { withFileTypes: true }).flatMap((entry) => {
		const rel = `${dir}/${entry.name}`;
		if (entry.isDirectory())
			return entry.name === 'node_modules' || entry.name.startsWith('.') ? [] : sources(rel);
		return entry.name.endsWith('.ts') ? [rel] : [];
	});
}

test('no file of the package deletes a folder another way, but for a path written out in it', () => {
	const WRITTEN: readonly string[] = [
		'bench/build-time.ts: path.join(target.app, dir)',
		"e2e/fresh-stores.ts: path.resolve('node_modules/.ogygia/image/files')",
		'e2e/image.spec.ts: added',
		'e2e/image.spec.ts: path.join(app, again)',
		'e2e/app-kit3/vite.config.ts: PAGES',
		'test/kit3-app.ts: PAGES',
		'test/markdown-cache-key.test.ts: copies',
		'test/remove-dir.ts: at'
	];
	const found: string[] = [];
	for (const dir of ['test', 'e2e', 'bench'])
		for (const rel of sources(dir)) {
			if (rel === 'test/remove-dir.test.ts') continue;
			const code = fs.readFileSync(path.join(PACKAGE, rel), 'utf8');
			for (const [, at, rimrafed] of code.matchAll(
				/\b(?:rmSync|rmdirSync|promises\.(?:rm|rmdir))\((.*?), \{|\brimraf(?:Sync)?\((.*?)\)/g
			))
				found.push(`${rel}: ${at ?? rimrafed}`);
		}
	expect(found.sort()).toEqual([...WRITTEN].sort());
});

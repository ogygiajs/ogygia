// A build's end deletes its run's notes folder, whose path the environment hands it (and a process
// inherits the environment of the one that started it). It deletes only a folder right under the
// image cache's `runs` folder, or with no cache, right under the `runs` folder of this user's own
// folder in the system's temporary folder; any other is kept, and the build says so and goes on.
// Every test runs with a temporary folder of its own (TMPDIR), and every folder it really deletes is
// one it made there; the others are checked with the delete mocked.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __set_build_cache_root } from '@ogygia/compiler';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { RenderConfig } from '../src/config.ts';
import { build_handoff, leave_handoff, type OpenRun } from '../src/handoff.ts';
import { recipe_path, recipe_tail, type Recipe } from '../src/recipe.ts';
import { remoteImage } from '../src/remote-image.ts';
import { note_built } from '../src/store.ts';
import { handoff_for, late_run, start_run, write_built } from '../src/vite/build-files.ts';
import { open_run } from './open-run.ts';
import { remove_dir } from './remove-dir.ts';

vi.hoisted(() => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
});

const CFG: RenderConfig = {
	formats: ['webp'],
	breakpoints: [320],
	presets: {},
	paths: { base: '', assets: '', app_dir: '_app' },
	warmed: true
};

const CODE_RE = /\/e\/image_run_kept/;
const REFUSED_RE = /\/e\/image_run_refused/;

let said: string[] = [];
const made: string[] = [];

function temp(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
	made.push(dir);
	return dir;
}

let cache_root = '';
let tmp = '';
const TMPDIR = process.env.TMPDIR;

function own_temp_runs(): string {
	return path.join(tmp, `ogygia-image-${process.getuid?.() ?? 'user'}`, 'runs');
}

beforeEach(() => {
	said = [];
	vi.spyOn(console, 'warn').mockImplementation((m: unknown) => void said.push(String(m)));
	tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'og-image-tmp-'));
	process.env.TMPDIR = tmp;
	cache_root = temp('og-image-cache-');
	__set_build_cache_root(cache_root);
});

afterEach(() => {
	vi.restoreAllMocks();
	__set_build_cache_root(undefined);
	delete process.env.__OGYGIA_IMAGE_BUILD;
	if (TMPDIR === undefined) delete process.env.TMPDIR;
	else process.env.TMPDIR = TMPDIR;
	for (const dir of made.splice(0)) remove_dir(dir);
	remove_dir(tmp);
});

function output(): string {
	const out = temp('og-image-out-');
	fs.mkdirSync(path.join(out, 'prerendered'));
	return out;
}

async function own_run(): Promise<{
	run: OpenRun;
	runs: string;
	cache: string;
}> {
	const run = await open_run();
	made.push(path.dirname(run.minted));
	const runs = path.dirname(path.dirname(run.minted));
	return { run, runs, cache: path.dirname(runs) };
}

function marked(dir: string): string {
	const marker = path.join(dir, 'marker.txt');
	fs.writeFileSync(marker, 'kept');
	return marker;
}

/** The run the next server leg starts when the environment names `minted`, which is not the image's:
 *  a run of its own. */
async function refused(run: OpenRun, minted: string): Promise<OpenRun> {
	leave_handoff({ ...run, minted });
	const started = await start_run(process.cwd(), output());
	expect(started.minted).not.toBe(minted);
	made.push(path.dirname(started.minted));
	return started;
}

test("a notes file the environment names outside the image's runs folders is not used: the build notes in a run of its own, writes nothing there, says so, and its end deletes nothing there", async () => {
	const { run } = await own_run();
	const outside = temp('og-image-outside-');
	marked(outside);
	const minted = path.join(outside, 'minted.txt');
	const started = await refused(run, minted);
	expect(fs.existsSync(path.dirname(started.minted))).toBe(true);
	await write_built({ ...run, minted }, CFG, [], output());
	expect(fs.readdirSync(outside)).toEqual(['marker.txt']);
	expect(said).toHaveLength(2);
	expect(said[0]).toMatch(REFUSED_RE);
	expect(said[1]).toMatch(CODE_RE);
});

test('a relative notes path the environment names is not used, though it names a folder of the working one, and its end deletes nothing there', async () => {
	const { run } = await own_run();
	const cwd = temp('og-image-cwd-');
	fs.mkdirSync(path.join(cwd, 'run'));
	marked(path.join(cwd, 'run'));
	const minted = path.join('run', 'minted.txt');
	const was = process.cwd();
	process.chdir(cwd);
	try {
		await refused(run, minted);
		await write_built({ ...run, minted }, CFG, [], output());
	} finally {
		process.chdir(was);
	}
	expect(fs.readdirSync(path.join(cwd, 'run'))).toEqual(['marker.txt']);
	expect(said).toHaveLength(2);
	expect(said[0]).toMatch(REFUSED_RE);
	expect(said[1]).toMatch(CODE_RE);
});

test("a dev server handed a notes file outside the image's runs folders keeps its store and says so, and the environment it hands on names no notes", async () => {
	const { run } = await own_run();
	const outside = temp('og-image-outside-');
	leave_handoff({ ...run, minted: path.join(outside, 'minted.txt') });
	const held = await handoff_for(false);
	expect(held).toMatchObject({ kind: 'served', store: run.store, remote: run.remote });
	expect(build_handoff()?.kind).toBe('served');
	expect(fs.readdirSync(outside)).toEqual([]);
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(REFUSED_RE);
});

test("a notes file in a run folder that is a link in the image's runs folder is not used, and the build says so", async () => {
	const { run, runs } = await own_run();
	const target = temp('og-image-target-');
	const link = path.join(runs, `link-${path.basename(target)}`);
	fs.symlinkSync(target, link);
	try {
		await refused(run, path.join(link, 'minted.txt'));
	} finally {
		fs.unlinkSync(link);
	}
	expect(fs.readdirSync(target)).toEqual([]);
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(REFUSED_RE);
});

test("a notes file in a run another build opened in the image cache's runs folder is used as it is, and nothing is said", async () => {
	const { run, runs } = await own_run();
	const other = path.join(runs, 'other-run');
	fs.mkdirSync(other);
	made.push(other);
	leave_handoff({ ...run, minted: path.join(other, 'minted.txt') });
	const started = await start_run(process.cwd(), output());
	expect(started.minted).toBe(path.join(other, 'minted.txt'));
	expect(said).toEqual([]);
});

function mock_delete(): string[] {
	const deleted: string[] = [];
	vi.spyOn(fs, 'rmSync').mockImplementation((at) => void deleted.push(String(at)));
	return deleted;
}

const REFUSED: readonly [string, (at: { runs: string; cache: string; id: string }) => string][] = [
	['the runs folder itself', ({ runs }) => runs],
	['the image cache', ({ cache }) => cache],
	['a folder in a run', ({ runs, id }) => path.join(runs, id, 'inner')],
	['a run named through `..`', ({ runs, id }) => `${runs}/../runs/${id}`],
	['a run named through `.`', ({ runs, id }) => `${runs}/./${id}`],
	['the working folder', () => process.cwd()],
	['the root folder', () => path.parse(process.cwd()).root],
	['the temporary folder', () => fs.realpathSync(os.tmpdir())]
];

for (const [name, folder] of REFUSED)
	test(`an end deletes nothing when its notes folder is ${name}, and says so`, async () => {
		const { run, runs, cache } = await own_run();
		const id = path.basename(path.dirname(run.minted));
		const at = folder({ runs, cache, id });
		fs.mkdirSync(at, { recursive: true });
		const deleted = mock_delete();
		const minted = `${at.endsWith(path.sep) ? at : at + path.sep}minted.txt`;
		await write_built({ ...run, minted }, CFG, [], output());
		expect(deleted).toEqual([]);
		expect(said).toHaveLength(1);
		expect(said[0]).toMatch(CODE_RE);
	});

test('an end deletes nothing when its notes folder is a link in the runs folder, and says so', async () => {
	const { run, runs } = await own_run();
	const target = temp('og-image-target-');
	const link = path.join(runs, `link-${path.basename(target)}`);
	fs.symlinkSync(target, link);
	try {
		const deleted = mock_delete();
		await write_built({ ...run, minted: path.join(link, 'minted.txt') }, CFG, [], output());
		expect(deleted).toEqual([]);
	} finally {
		fs.unlinkSync(link);
	}
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

test('an end deletes nothing when its run folder holds the working folder or the app, and says so', async () => {
	const { run } = await own_run();
	const folder = path.dirname(run.minted);
	const inner = path.join(folder, 'app');
	fs.mkdirSync(inner);
	const deleted = mock_delete();
	await write_built({ ...run, root: inner }, CFG, [], output());
	const was = process.cwd();
	process.chdir(folder);
	try {
		await write_built(run, CFG, [], output());
	} finally {
		process.chdir(was);
	}
	expect(deleted).toEqual([]);
	expect(said).toHaveLength(2);
	for (const line of said) expect(line).toMatch(CODE_RE);
});

test("a relative notes path is kept even from inside the runs folder, where it names a run's own folder", async () => {
	const { run, runs } = await own_run();
	const id = path.basename(path.dirname(run.minted));
	const deleted = mock_delete();
	const was = process.cwd();
	process.chdir(runs);
	try {
		await write_built({ ...run, minted: path.join(id, 'minted.txt') }, CFG, [], output());
	} finally {
		process.chdir(was);
	}
	expect(deleted).toEqual([]);
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

test("a run another process started in the image cache is deleted by this one's end, which started no run there", async () => {
	const { run } = await own_run();
	vi.resetModules();
	(await import('@ogygia/compiler')).__set_build_cache_root(cache_root);
	const fresh = await import('../src/vite/build-files.ts');
	const deleted = mock_delete();
	await fresh.write_built(run, CFG, [], output());
	expect(deleted).toEqual([path.dirname(run.minted)]);
	expect(said).toEqual([]);
});

test('an end whose notes folder is gone deletes nothing and says nothing', async () => {
	const { run, runs } = await own_run();
	const deleted = mock_delete();
	await write_built(
		{ ...run, minted: path.join(runs, 'never-made', 'minted.txt') },
		CFG,
		[],
		output()
	);
	expect(deleted).toEqual([]);
	expect(said).toEqual([]);
});

test("an end keeps its own run's folder when it is named through a link to the runs folder, and says so", async () => {
	const { run, runs } = await own_run();
	const id = path.basename(path.dirname(run.minted));
	const link = path.join(temp('og-image-link-'), 'runs');
	fs.symlinkSync(runs, link);
	const deleted = mock_delete();
	await write_built({ ...run, minted: path.join(link, id, 'minted.txt') }, CFG, [], output());
	expect(deleted).toEqual([]);
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

test("an end deletes its own run's folder by the runs folder's own path, though the path it is handed goes through a link to a folder above it", async () => {
	const { run, runs, cache } = await own_run();
	const id = path.basename(path.dirname(run.minted));
	const link = path.join(temp('og-image-link-'), 'image');
	fs.symlinkSync(cache, link);
	const deleted = mock_delete();
	await write_built(
		{ ...run, minted: path.join(link, 'runs', id, 'minted.txt') },
		CFG,
		[],
		output()
	);
	expect(deleted).toEqual([path.join(fs.realpathSync(runs), id)]);
	expect(said).toEqual([]);
});

test('an end keeps a run in an image cache whose runs folder is itself a link, and says so', async () => {
	const elsewhere = path.join(temp('og-image-elsewhere-'), 'runs');
	fs.mkdirSync(elsewhere);
	fs.mkdirSync(path.join(cache_root, 'image'), { recursive: true });
	fs.symlinkSync(elsewhere, path.join(cache_root, 'image', 'runs'));
	const { run } = await own_run();
	const marker = marked(path.dirname(run.minted));
	await write_built(run, CFG, [], output());
	expect(fs.readFileSync(marker, 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

test('an end deletes its run in an image cache inside the app, from the app as the working folder', async () => {
	const app = temp('og-image-app-');
	__set_build_cache_root(path.join(app, 'node_modules', '.ogygia'));
	const was = process.cwd();
	process.chdir(app);
	try {
		const { run } = await own_run();
		expect(run.minted.startsWith(app + path.sep)).toBe(true);
		await write_built(run, CFG, [], output());
		expect(fs.existsSync(path.dirname(run.minted))).toBe(false);
	} finally {
		process.chdir(was);
	}
	expect(said).toEqual([]);
});

test('an end deletes its run though the image cache has moved since the run was opened (a plugin that points the cache at the app after this one started its run)', async () => {
	const { run } = await own_run();
	__set_build_cache_root(temp('og-image-cache-moved-'));
	await write_built(run, CFG, [], output());
	expect(fs.existsSync(path.dirname(run.minted))).toBe(false);
	expect(said).toEqual([]);
});

test('with the image cache, a run in the runs folder of this user’s own temporary folder is deleted too', async () => {
	const { run } = await own_run();
	const other = path.join(own_temp_runs(), 'a-run');
	fs.mkdirSync(other, { recursive: true, mode: 0o700 });
	const deleted = mock_delete();
	await write_built({ ...run, minted: path.join(other, 'minted.txt') }, CFG, [], output());
	expect(deleted).toEqual([other]);
	expect(said).toEqual([]);
});

test("with no cache folder (a read-only install), a build's run is in the runs folder of this user's own folder in the temporary folder, and its end deletes it", async () => {
	__set_build_cache_root(null);
	const { run } = await own_run();
	expect(path.dirname(path.dirname(run.minted))).toBe(own_temp_runs());
	const out = output();
	await write_built(await start_run(process.cwd(), out), CFG, [], out);
	expect(fs.existsSync(path.dirname(run.minted))).toBe(false);
	expect(said).toEqual([]);
});

test("with no cache folder, a run is deleted by its own folder's path though the temporary folder is named through a link, by another process's end too", async () => {
	const real = temp('og-image-real-tmp-');
	const link = path.join(tmp, 'linked-tmp');
	fs.symlinkSync(real, link);
	process.env.TMPDIR = link;
	__set_build_cache_root(null);
	const { run } = await own_run();
	expect(run.minted.startsWith(link + path.sep)).toBe(true);
	vi.resetModules();
	(await import('@ogygia/compiler')).__set_build_cache_root(null);
	const fresh = await import('../src/vite/build-files.ts');
	const deleted = mock_delete();
	await fresh.write_built(run, CFG, [], output());
	expect(deleted).toEqual([
		path.join(
			real,
			`ogygia-image-${process.getuid?.() ?? 'user'}`,
			'runs',
			path.basename(path.dirname(run.minted))
		)
	]);
	expect(said).toEqual([]);
});

test('with no cache folder, a run in a temporary folder named like one this process made, which it did not make, is kept, and the build says so', async () => {
	const { run } = await own_run();
	__set_build_cache_root(null);
	const forged = path.join(tmp, `og-img-${process.pid}-forged`, 'runs', 'a-run');
	fs.mkdirSync(forged, { recursive: true });
	const marker = marked(forged);
	await write_built({ ...run, minted: path.join(forged, 'minted.txt') }, CFG, [], output());
	expect(fs.readFileSync(marker, 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

test("with no cache folder, a run in this user's temporary folder is kept when another user could open that folder, and the build says so", async () => {
	const { run } = await own_run();
	__set_build_cache_root(null);
	const other = path.join(own_temp_runs(), 'a-run');
	fs.mkdirSync(other, { recursive: true });
	fs.chmodSync(path.dirname(own_temp_runs()), 0o755);
	const marker = marked(other);
	await write_built({ ...run, minted: path.join(other, 'minted.txt') }, CFG, [], output());
	expect(fs.readFileSync(marker, 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

test("with no cache folder and a temporary folder that is not this user's alone, a build's run is in its own new temporary folder, and its end deletes it and says nothing", async () => {
	__set_build_cache_root(null);
	fs.mkdirSync(path.dirname(own_temp_runs()), { mode: 0o755 });
	const { run } = await own_run();
	const runs = path.dirname(path.dirname(run.minted));
	expect(runs).not.toBe(own_temp_runs());
	expect(path.basename(path.dirname(runs))).toMatch(/^og-img-/);
	const out = output();
	await write_built(await start_run(process.cwd(), out), CFG, [], out);
	expect(fs.existsSync(path.dirname(run.minted))).toBe(false);
	expect(said).toEqual([]);
});

test("with no cache folder, a run in this user's temporary folder is kept when another user could open that folder after this build opened its run there, and the build says so", async () => {
	__set_build_cache_root(null);
	const { run } = await own_run();
	expect(path.dirname(path.dirname(run.minted))).toBe(own_temp_runs());
	fs.chmodSync(path.dirname(own_temp_runs()), 0o777);
	const planted = path.join(own_temp_runs(), 'planted');
	fs.mkdirSync(planted);
	const marker = marked(planted);
	await write_built({ ...run, minted: path.join(planted, 'minted.txt') }, CFG, [], output());
	expect(fs.readFileSync(marker, 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

test("a live server's tidy of this user's temporary folder keeps the builds' runs folder", async () => {
	const { runtime_store } = await import('../src/store.ts');
	const runs = own_temp_runs();
	const root = path.dirname(runs);
	fs.mkdirSync(path.join(root, 'v0-old'), { recursive: true, mode: 0o700 });
	fs.mkdirSync(runs, { mode: 0o700 });
	const long_ago = new Date(Date.now() - 8 * 24 * 3600 * 1000);
	fs.utimesSync(path.join(root, 'v0-old'), long_ago, long_ago);
	fs.utimesSync(runs, long_ago, long_ago);
	expect(runtime_store('8.0.0', tmp)).not.toBeNull();
	await expect.poll(() => fs.existsSync(path.join(root, 'v0-old'))).toBe(false);
	expect(fs.existsSync(runs)).toBe(true);
});

test('with no cache folder, every watch rebuild whose end is late makes no folder at all', async () => {
	const { run } = await own_run();
	__set_build_cache_root(null);
	const outs = [output(), output(), output()];
	const made_temp = vi.spyOn(fs, 'mkdtempSync');
	const made_dir = vi.spyOn(fs, 'mkdirSync');
	for (const out of outs) {
		const late = late_run(run);
		expect(fs.existsSync(path.dirname(late.minted))).toBe(false);
		await write_built(late, CFG, [], out, undefined, undefined, new Map(), true);
	}
	expect(made_temp).not.toHaveBeenCalled();
	expect(made_dir).not.toHaveBeenCalled();
	expect(said).toEqual([]);
});

test("with no cache folder, a run folder the environment names in another process's temporary cache is not used, and its end deletes nothing there, and the build says so", async () => {
	const { run } = await own_run();
	__set_build_cache_root(null);
	const other = path.join(temp(`og-img-${process.pid + 1}-`), 'runs', 'a-run');
	fs.mkdirSync(other, { recursive: true });
	marked(other);
	const minted = path.join(other, 'minted.txt');
	await refused(run, minted);
	await write_built({ ...run, minted }, CFG, [], output());
	expect(fs.readdirSync(other)).toEqual(['marker.txt']);
	expect(said).toHaveLength(2);
	expect(said[0]).toMatch(REFUSED_RE);
	expect(said[1]).toMatch(CODE_RE);
});

function throwing_delete(): void {
	vi.spyOn(fs, 'rmSync').mockImplementation(() => {
		throw new Error('EACCES: permission denied');
	});
}

test('a run folder that cannot be deleted fails no build, and the build says so', async () => {
	const { run } = await own_run();
	throwing_delete();
	await write_built(run, CFG, [], output());
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
	expect(said[0]).toMatch(/EACCES/);
});

test("a run folder that cannot be deleted leaves the build's own image error the one thrown, and the build says so", async () => {
	const { run } = await own_run();
	const cover = remoteImage('https://images.example.com/a.jpg', {
		width: 2400,
		height: 1600
	});
	const recipe: Recipe = {
		...cover,
		width: 64,
		height: 43,
		format: 'webp',
		from: 'remote'
	};
	note_built(run.minted, recipe_path(recipe, recipe_tail(recipe, [''])));
	throwing_delete();
	await expect(write_built(run, CFG, [], output())).rejects.toMatchObject({
		code: 'image_unsettled'
	});
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(CODE_RE);
});

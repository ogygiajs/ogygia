// A build's store and remote folders come from the environment, which any process inherits. The
// image code deletes in a store (files a month old, the oldest past its size) and writes in both, so
// it takes one from the environment only when it is inside a folder the image code owns: the image
// cache, a temporary one its own build made, or this user's own temporary folder while it is this
// user's alone. Any other is refused, said, and the build's own is used. Every test runs with a
// temporary folder of its own (TMPDIR), and every folder it names is one it made there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { __set_build_cache_root } from '@ogygia/compiler';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { RenderConfig } from '../src/config.ts';
import { leave_handoff, type OpenRun } from '../src/handoff.ts';
import { sharp_maker } from '../src/makers/sharp-at.ts';
import { FileStore } from '../src/store.ts';
import { handoff_for, start_run, write_built } from '../src/vite/build-files.ts';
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

const REFUSED_RE = /\/e\/image_folder_refused/;
const RUN_KEPT_RE = /\/e\/image_run_kept/;
const DAY_MS = 24 * 3600 * 1000;

let said: string[] = [];
const made: string[] = [];
let cache_root = '';
let tmp = '';
const TMPDIR = process.env.TMPDIR;

function temp(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(tmp, prefix));
	made.push(dir);
	return dir;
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

/** A file in `dir`, two levels down as a store keeps its files, last changed 40 days ago. */
function old_file(dir: string): string {
	const file = path.join(dir, 'ab', 'kept.txt');
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, 'kept');
	const long_ago = new Date(Date.now() - 40 * DAY_MS);
	fs.utimesSync(file, long_ago, long_ago);
	return file;
}

/** Waits until the store of `dir` in this process has counted (and tidied) the files there. */
async function counted(dir: string): Promise<void> {
	await FileStore.shared(dir).find('nothing');
}

async function inherited(change: Partial<OpenRun>): Promise<OpenRun> {
	const run = await open_run();
	made.push(path.dirname(run.minted));
	leave_handoff({ ...run, ...change });
	return run;
}

test('a store folder the environment names outside the image cache is not used: its month-old file is kept, and the build warns and makes its files in a store of its own', async () => {
	const outside = temp('og-image-outside-');
	const file = old_file(outside);
	const own = await inherited({ store: outside });
	const started = await start_run(process.cwd(), output());
	expect(started.minted).toBe(own.minted);
	expect(started.store).toBe(own.store);
	await counted(started.store);
	expect(fs.readFileSync(file, 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(REFUSED_RE);
});

test('a remote folder the environment names outside the image cache is not used, and the build warns and uses its own', async () => {
	const outside = temp('og-image-outside-');
	const own = await inherited({ remote: outside });
	const started = await start_run(process.cwd(), output());
	expect(started.remote).toBe(own.remote);
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(REFUSED_RE);
});

test('a dev server handed a store and a remote folder outside the image cache uses its own, and says so once for each', async () => {
	const outside = temp('og-image-outside-');
	const file = old_file(outside);
	leave_handoff({
		kind: 'served',
		store: outside,
		root: process.cwd(),
		avif_effort: 4,
		remote: path.join(outside, 'remote')
	});
	const held = await handoff_for(false);
	expect(held.store.startsWith(cache_root + path.sep)).toBe(true);
	expect(held.remote.startsWith(cache_root + path.sep)).toBe(true);
	await counted(held.store);
	const again = await handoff_for(false);
	expect(again.store).toBe(held.store);
	expect(fs.readFileSync(file, 'utf8')).toBe('kept');
	expect(said).toHaveLength(2);
	for (const line of said) expect(line).toMatch(REFUSED_RE);
});

test('a store folder reached through a link in the image cache that leads outside it is not used', async () => {
	const outside = temp('og-image-outside-');
	const file = old_file(outside);
	const own = await open_run();
	made.push(path.dirname(own.minted));
	const link = path.join(path.dirname(own.store), 'linked');
	fs.symlinkSync(outside, link);
	leave_handoff({ ...own, store: link });
	const started = await start_run(process.cwd(), output());
	expect(started.store).toBe(own.store);
	await counted(started.store);
	expect(fs.readFileSync(file, 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(REFUSED_RE);
});

test("the server's maker, handed a store folder outside the image cache, keeps its month-old file and uses a store of its own, and says so", async () => {
	const outside = temp('og-image-outside-');
	const file = old_file(outside);
	leave_handoff({
		kind: 'served',
		store: outside,
		root: process.cwd(),
		avif_effort: 4,
		remote: ''
	});
	const store = sharp_maker(4).store as FileStore | null;
	await store?.find('nothing');
	expect(store?.dir).not.toBe(outside);
	expect(fs.readFileSync(file, 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(REFUSED_RE);
});

test('a store folder in the image cache that another build handed this one is used as is, and nothing is said', async () => {
	const own = await open_run();
	made.push(path.dirname(own.minted));
	const other = path.join(path.dirname(own.store), 'v0-other');
	fs.mkdirSync(other);
	leave_handoff({ ...own, store: other });
	const started = await start_run(process.cwd(), output());
	expect(started.store).toBe(other);
	expect((sharp_maker(4).store as FileStore | null)?.dir).toBe(other);
	expect(said).toEqual([]);
});

const IN_WORKER = `
const { parentPort } = require('node:worker_threads');
const said = [];
console.warn = (m) => said.push(String(m));
import(process.env.SHARP_AT).then((m) => {
	const store = m.sharp_maker(4).store;
	parentPort.postMessage({ dir: store && store.dir, said });
});
`;

test("a prerender worker the build starts uses the build's own store, and says nothing", async () => {
	const own = await open_run();
	made.push(path.dirname(own.minted));
	const env = {
		...process.env,
		SHARP_AT: pathToFileURL(path.resolve(import.meta.dirname, '../src/makers/sharp-at.ts')).href
	};
	const worker = new Worker(IN_WORKER, { eval: true, env });
	try {
		const got = await new Promise<{ dir: string | null; said: string[] }>((resolve, reject) => {
			worker.once('message', resolve);
			worker.once('error', reject);
		});
		expect(got).toEqual({ dir: own.store, said: [] });
	} finally {
		await worker.terminate();
	}
});

test("with no cache folder and a temporary folder that is not this user's alone, a run in the build's own new temporary folder is kept once that folder is open to others, and the build says so", async () => {
	__set_build_cache_root(null);
	fs.mkdirSync(path.join(tmp, `ogygia-image-${process.getuid?.() ?? 'user'}`), { mode: 0o755 });
	const run = await open_run();
	const runs = path.dirname(path.dirname(run.minted));
	const own = path.dirname(runs);
	expect(path.basename(own)).toMatch(/^og-img-/);
	fs.chmodSync(own, 0o777);
	const planted = path.join(runs, 'planted');
	fs.mkdirSync(planted);
	fs.writeFileSync(path.join(planted, 'marker.txt'), 'kept');
	await write_built({ ...run, minted: path.join(planted, 'minted.txt') }, CFG, [], output());
	expect(fs.readFileSync(path.join(planted, 'marker.txt'), 'utf8')).toBe('kept');
	expect(said).toHaveLength(1);
	expect(said[0]).toMatch(RUN_KEPT_RE);
});

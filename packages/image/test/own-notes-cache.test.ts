// A separate-process build whose app folder is not its working folder keeps its open run from the
// app's image cache, because the cache its config points at vouches for the run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getEnvironmentData, setEnvironmentData } from 'node:worker_threads';
import { __set_build_cache_root, configure_build_cache } from '@ogygia/compiler';
import { afterEach, expect, test, vi } from 'vitest';
import { leave_handoff } from '../src/handoff.ts';
import { handoff_for } from '../src/vite/build-files.ts';
import { remove_dir } from './remove-dir.ts';

vi.hoisted(() => {
	delete process.env.__OGYGIA_IMAGE_BUILD;
});

const HOMES = 'ogygia-image-homes';
const said: string[] = [];
const was = process.cwd();
const made: string[] = [];
const homes = getEnvironmentData(HOMES);

function temp(prefix: string): string {
	const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
	made.push(dir);
	return dir;
}

afterEach(() => {
	vi.restoreAllMocks();
	__set_build_cache_root(undefined);
	delete process.env.__OGYGIA_IMAGE_BUILD;
	setEnvironmentData(HOMES, homes);
	process.chdir(was);
	for (const dir of made.splice(0)) remove_dir(dir);
});

test("a separate-process build whose app folder is not its working folder keeps its open run from the app's image cache", async () => {
	vi.spyOn(console, 'warn').mockImplementation((m: unknown) => void said.push(String(m)));
	const app = temp('og-image-app-');
	const work = temp('og-image-work-');
	configure_build_cache(app);
	const cache = path.join(app, 'node_modules', '.ogygia', 'image');
	const store = path.join(cache, 'files', 'v0-test');
	const remote = path.join(cache, 'remote');
	const minted = path.join(cache, 'runs', 'a-run', 'minted.txt');
	fs.mkdirSync(store, { recursive: true });
	fs.mkdirSync(remote, { recursive: true });
	fs.mkdirSync(path.dirname(minted), { recursive: true });
	leave_handoff({
		kind: 'open',
		store,
		root: app,
		avif_effort: 4,
		remote,
		minted,
		mark: '//a1b2c3d4e5f6.ogygia.invalid'
	});
	setEnvironmentData(HOMES, []);
	process.chdir(work);
	const held = await handoff_for(true, app, 4);
	expect(held).toMatchObject({ kind: 'open', minted, store, remote });
	expect(said).toEqual([]);
});

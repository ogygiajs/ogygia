// The file store: files kept on disk by key, at most a size of them, the least recently used going
// first, files unused for a month going at start. `@ogygia/image` and `memo()` both keep their
// files in it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { FileStore } from '../src/store.ts';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('FileStore', () => {
	test('keeps at most its size: the least recently asked files go first, while the server runs', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-store-cap-'));
		const s = new FileStore(dir, 1000);
		await s.keep('a', new Uint8Array(400));
		await s.keep('b', new Uint8Array(400));
		expect(await s.find('a')).not.toBeNull();
		await s.keep('c', new Uint8Array(400));
		await expect.poll(() => fs.existsSync(s.file('b'))).toBe(false);
		expect(await s.find('a')).not.toBeNull();
		expect(await s.find('c')).not.toBeNull();
	});

	test('counts the files a past run left against its size', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-store-cap-'));
		const past = new FileStore(dir, 10_000);
		await past.keep('old', new Uint8Array(600));
		const s = new FileStore(dir, 1000);
		await s.load();
		await s.keep('new', new Uint8Array(600));
		await expect.poll(() => fs.existsSync(s.file('old'))).toBe(false);
		expect(await s.find('new')).not.toBeNull();
	});

	test('a file made long ago but asked for since is kept at the next start: files age by last use', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-store-age-'));
		const s = new FileStore(dir);
		await s.keep('used', new Uint8Array(10));
		await s.keep('unused', new Uint8Array(10));
		const long_ago = new Date(Date.now() - 40 * 24 * 3600 * 1000);
		fs.utimesSync(s.file('used'), long_ago, long_ago);
		fs.utimesSync(s.file('unused'), long_ago, long_ago);
		expect(await s.find('used')).not.toBeNull();
		await expect
			.poll(() => Date.now() - fs.statSync(s.file('used')).mtimeMs < 24 * 3600 * 1000)
			.toBe(true);
		await new FileStore(dir).load();
		expect(fs.existsSync(s.file('used'))).toBe(true);
		expect(fs.existsSync(s.file('unused'))).toBe(false);
	});

	test("every user of one folder in a process shares one store, so its size holds for a dev server's whole run", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-store-shared-'));
		await new FileStore(dir, 10_000).keep('old', new Uint8Array(600));
		const s = FileStore.shared(dir, 1000);
		expect(FileStore.shared(dir, 1000)).toBe(s);
		await s.keep('new', new Uint8Array(600));
		await expect.poll(() => fs.existsSync(s.file('old'))).toBe(false);
	});

	test('reads a kept file back whole, and a key never kept as null', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-store-read-'));
		const s = new FileStore(dir);
		await s.keep('k', new Uint8Array([7, 8, 9]));
		expect(await s.read('k')).toEqual(new Uint8Array([7, 8, 9]));
		expect(await s.read('never')).toBeNull();
	});

	test("a write that fails is said once per streak, through the store's own reporter", async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'og-store-fail-'));
		const blocked = path.join(dir, 'blocked');
		fs.writeFileSync(blocked, '');
		const failed = vi.fn();
		const s = new FileStore(blocked, 1000, failed);
		expect(await s.keep('a', new Uint8Array(1))).toBe(false);
		expect(await s.keep('b', new Uint8Array(1))).toBe(false);
		expect(failed).toHaveBeenCalledTimes(1);
		expect(failed).toHaveBeenCalledWith(blocked, expect.any(String));
	});
});

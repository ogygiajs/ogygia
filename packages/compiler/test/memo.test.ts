// memo(key, make): bytes made once, kept in the build cache's file store, read back on every
// build after; one run per key for every caller at the time, never a failure kept, and an entry
// that does not check out made again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __set_build_cache_root } from '../src/build-cache.ts';
import { memo } from '../src/memo.ts';

let root: string;
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const text = (data: Uint8Array): string => new TextDecoder().decode(data);

function entries(): string[] {
	const dir = path.join(root, 'memo');
	if (!fs.existsSync(dir)) return [];
	return fs
		.readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((e) => e.isFile() && e.name !== '.used')
		.map((e) => path.join(e.parentPath, e.name));
}

beforeEach(() => {
	root = fs.mkdtempSync(path.join(os.tmpdir(), 'og-memo-'));
	__set_build_cache_root(root);
});

afterEach(() => {
	vi.restoreAllMocks();
	__set_build_cache_root(undefined);
});

describe('memo', () => {
	it('a miss runs make, keeps its bytes, and gives them', async () => {
		const make = vi.fn(() => bytes('card'));
		expect(text(await memo('a', make))).toBe('card');
		expect(make).toHaveBeenCalledTimes(1);
		expect(entries()).toHaveLength(1);
	});

	it('a hit reads the kept bytes back and never runs make', async () => {
		await memo(['card', 'post-1'], () => bytes('first'));
		const make = vi.fn(() => bytes('second'));
		expect(text(await memo(['card', 'post-1'], make))).toBe('first');
		expect(make).not.toHaveBeenCalled();
	});

	it('an entry is kept under node_modules/.ogygia/memo, its bytes behind a head', async () => {
		await memo('kept', () => bytes('on disk'));
		const [file] = entries();
		expect(path.relative(root, file!).split(path.sep)[0]).toBe('memo');
		const whole = fs.readFileSync(file!);
		expect(whole.subarray(0, 8).toString()).toBe('ogmemo01');
		expect(whole.subarray(72).toString()).toBe('on disk');
	});

	it('an entry written by an earlier build is read back', async () => {
		await memo('earlier', () => bytes('from the last build'));
		const [file] = entries();
		const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'og-memo-next-'));
		fs.cpSync(root, copy, { recursive: true });
		__set_build_cache_root(copy);
		expect(fs.existsSync(path.join(copy, path.relative(root, file!)))).toBe(true);
		const make = vi.fn(() => bytes('again'));
		expect(text(await memo('earlier', make))).toBe('from the last build');
		expect(make).not.toHaveBeenCalled();
	});

	it('another key is a miss: a changed input never reads the old bytes', async () => {
		await memo(['card', 'title one'], () => bytes('one'));
		expect(text(await memo(['card', 'title two'], () => bytes('two')))).toBe('two');
		expect(text(await memo(['ab', 'c'], () => bytes('ab|c')))).toBe('ab|c');
		expect(text(await memo(['a', 'bc'], () => bytes('a|bc')))).toBe('a|bc');
		expect(text(await memo(['a'], () => bytes('string')))).toBe('string');
		expect(text(await memo([bytes('a')], () => bytes('bytes')))).toBe('bytes');
	});

	it('callers of one key at the same time share one run of make', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const make = vi.fn(async () => {
			await gate;
			return bytes('shared');
		});
		const all = Promise.all([memo('k', make), memo('k', make), memo(['k'], make)]);
		release();
		const got = await all;
		expect(make).toHaveBeenCalledTimes(1);
		expect(got.map(text)).toEqual(['shared', 'shared', 'shared']);
		expect(got[0]).not.toBe(got[1]);
	});

	it('a make that fails fails its callers, keeps nothing, and the next call runs make again', async () => {
		const failing = vi.fn(async () => {
			throw new Error('renderer down');
		});
		await expect(Promise.all([memo('f', failing), memo('f', failing)])).rejects.toThrow(
			'renderer down'
		);
		expect(failing).toHaveBeenCalledTimes(1);
		expect(entries()).toHaveLength(0);
		expect(text(await memo('f', () => bytes('fine now')))).toBe('fine now');
	});

	it('a make that gives anything but bytes fails with memo_not_bytes and keeps nothing', async () => {
		const wrong = (() => 'text') as unknown as () => Uint8Array;
		await expect(memo('s', wrong)).rejects.toMatchObject({ code: 'memo_not_bytes' });
		expect(entries()).toHaveLength(0);
	});

	it('a torn or changed entry is a miss: made again and written over', async () => {
		await memo('c', () => bytes('original bytes'));
		const [file] = entries();
		const whole = fs.readFileSync(file!);
		fs.writeFileSync(file!, whole.subarray(0, whole.length - 3));
		const make = vi.fn(() => bytes('remade'));
		expect(text(await memo('c', make))).toBe('remade');
		expect(make).toHaveBeenCalledTimes(1);

		const flipped = fs.readFileSync(file!);
		flipped[flipped.length - 1]! ^= 1;
		fs.writeFileSync(file!, flipped);
		expect(text(await memo('c', () => bytes('remade twice')))).toBe('remade twice');

		fs.writeFileSync(file!, 'not an entry');
		expect(text(await memo('c', () => bytes('remade thrice')))).toBe('remade thrice');
		const again = vi.fn(() => bytes('never'));
		expect(text(await memo('c', again))).toBe('remade thrice');
		expect(again).not.toHaveBeenCalled();
	});

	it("another key's entry moved into a key's place is a miss", async () => {
		await memo('one', () => bytes('one'));
		const [one] = entries();
		await memo('two', () => bytes('two'));
		const two = entries().find((f) => f !== one)!;
		fs.copyFileSync(one!, two);
		expect(text(await memo('two', () => bytes('two again')))).toBe('two again');
	});

	it('with no cache folder each call runs make and nothing is written', async () => {
		__set_build_cache_root(null);
		const make = vi.fn(() => bytes('uncached'));
		expect(text(await memo('n', make))).toBe('uncached');
		expect(text(await memo('n', make))).toBe('uncached');
		expect(make).toHaveBeenCalledTimes(2);
		expect(entries()).toHaveLength(0);
	});

	it('a write that fails still gives the bytes, and says build_store_write_failed', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(fs.promises, 'writeFile').mockRejectedValue(new Error('disk full'));
		expect(text(await memo('w2', () => bytes('answered')))).toBe('answered');
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/build_store_write_failed/));
	});
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compile_file, package_options, read_options } from 'ogygia-internal-macros/plugin';
import { afterEach, expect, it, vi } from 'vitest';
import { cloudflareKv, KV_LAG_MS, KV_META_WINDOWS } from '../src/backends/cloudflare-kv.ts';
import { dynamo } from '../src/backends/dynamo.ts';
import { redis_backend } from '../src/backends/redis.ts';
import { h36 } from '../src/hash.ts';
import { memory, tiered } from '../src/index.ts';
import type { MetaStore, PageEntry, VaryEntry } from '../src/types.ts';
import { fakeKv } from './fake-kv.ts';

afterEach(() => {
	vi.useRealTimers();
});

const leaf = {
	kind: 'leaf',
	varies: [],
	value: { resource: 'a' } as never,
	build: 'b',
	host: 'h',
	read: 1,
	written: 1,
	expires: 8e15
} as const;

function fake_timers(): void {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance']
	});
}

it('a Workers KV entry whose resource id is too long for a key is still evicted by that id', async () => {
	const kv = fakeKv();
	const b = cloudflareKv(kv);
	const id = `/${'x'.repeat(600)}`;
	expect(await b.put('k', leaf, { ttl: 60_000, id, tags: [] })).toBe(true);
	for (const name of kv.writes) expect(new TextEncoder().encode(name).length).toBeLessThan(512);
	expect(await b.evict({ ids: [id] })).toEqual([id]);
	expect(await b.get('k')).toBeNull();
});

it('a Workers KV meta write another process just made waits a window and lands, and gives up after KV_META_WINDOWS', async () => {
	fake_timers();
	const kv = fakeKv();
	const b = cloudflareKv(kv);
	await kv.put('og:m:r.page', JSON.stringify({ v: 'theirs', exp: Date.now() + 60_000 }));
	const ours = b.meta.put('r.page', 'ours', { ttl: 60 });
	await vi.advanceTimersByTimeAsync(5_000);
	expect(await ours).toBe(true);
	expect(await b.meta.get('r.page')).toBe('ours');

	const always_429 = {
		...kv,
		async put(): Promise<void> {
			throw Object.assign(new Error('429 Too Many Requests'), { status: 429 });
		}
	};
	let tries = 0;
	const counted = {
		...always_429,
		async put(): Promise<void> {
			tries++;
			return always_429.put();
		}
	};
	const busy = cloudflareKv(counted).meta.put('r.page', 'x', { ttl: 60 });
	const settled = busy.then(
		() => 'landed',
		(error: unknown) => String(error)
	);
	await vi.advanceTimersByTimeAsync(10_000);
	expect(await settled).toMatch(/429/);
	expect(tries).toBe(KV_META_WINDOWS);
});

it('a Workers KV put writes its index keys before its entry, and an index key another writer just wrote does not fail it', async () => {
	const kv = fakeKv();
	const b = cloudflareKv(kv);
	expect(await b.put('k', leaf, { ttl: 60_000, id: '/a', tags: ['t'] })).toBe(true);
	expect(kv.writes.at(-1)).toBe('og:e:k');
	expect(kv.writes.slice(0, -1).every((k) => k.startsWith('og:i:') || k.startsWith('og:t:'))).toBe(
		true
	);

	const raced = fakeKv();
	await raced.put(`og:i:/a\0${h36('k')}`, 'k');
	expect(await cloudflareKv(raced).put('k', leaf, { ttl: 60_000, id: '/a', tags: [] })).toBe(true);
});

it('a Workers KV put that lands while its page is evicted is taken out by the evict’s second pass, once KV’s read lag has passed (#3277)', async () => {
	fake_timers();
	const kv = fakeKv();
	let raced = null as Promise<boolean> | null;
	const b = cloudflareKv({
		...kv,
		async delete(key) {
			await kv.delete(key);
			// a put for the same page lands between the evict's entry delete and its index delete
			if (key === 'og:e:k' && raced === null) {
				vi.setSystemTime(Date.now() + 2_000);
				raced = b.put('k', { ...leaf, written: 2 }, { ttl: 600_000, id: '/a', tags: [] });
				await raced;
			}
		}
	});
	expect(await b.put('k', leaf, { ttl: 600_000, id: '/a', tags: [] })).toBe(true);
	expect(await b.evict({ ids: ['/a'] })).toEqual(['/a']);
	expect(await raced).toBe(true);
	await vi.advanceTimersByTimeAsync(KV_LAG_MS + 1_000);
	expect(await b.get('k')).toBeNull();
});

it('a Workers KV evict whose second pass fails says postrender_evict_failed, and its first pass still evicted the page', async () => {
	fake_timers();
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const kv = fakeKv();
	let lists = 0;
	const b = cloudflareKv({
		...kv,
		async list(o) {
			// the first pass lists; the second one, a lag later, is refused
			if (++lists > 1) throw new Error('KV list refused');
			return kv.list(o);
		}
	});
	expect(await b.put('k', leaf, { ttl: 600_000, id: '/a', tags: [] })).toBe(true);
	expect(await b.evict({ ids: ['/a'] })).toEqual(['/a']);
	expect(await b.get('k')).toBeNull();
	await vi.advanceTimersByTimeAsync(KV_LAG_MS + 1_000);
	expect(lists).toBe(2);
	expect(warn.mock.calls.flat().map(String).join('\n')).toContain('postrender_evict_failed');
	warn.mockRestore();
});

const no_meta: MetaStore = {
	get: async () => null,
	put: async () => false,
	delete: async () => false
};

it('a DynamoDB item past its expires reads as none while the table still holds it', async () => {
	const now = Date.now();
	const held: VaryEntry<PageEntry> = { ...leaf, written: now - 2_000, expires: now - 1_000 };
	const b = dynamo({
		get: async () => ({ entry: held }),
		put: async () => true,
		queryIds: async () => [],
		deleteKeys: async () => undefined,
		meta: no_meta
	});
	expect(await b.get('k')).toBeNull();
});

it('a memory entry too big to fit keeps what the key held, still evicted by its id', async () => {
	const b = memory({ maxBytes: 4_000 });
	expect(await b.put('k', leaf, { ttl: 60_000, id: '/old', tags: ['t'] })).toBe(true);
	const big = { ...leaf, value: { resource: 'x'.repeat(10_000) } as never };
	await expect(b.put('k', big, { ttl: 60_000, id: '/new', tags: [] })).rejects.toMatchObject({
		written: false
	});
	expect(await b.get('k')).not.toBeNull();
	expect(await b.evict({ tags: ['t'] })).toEqual(['/old']);
	expect(await b.get('k')).toBeNull();
});

it("the memory backend's cache bounds are literals its build checks, so their runtime checks fold away", () => {
	const file = fileURLToPath(new URL('../src/backends/memory.ts', import.meta.url));
	const options = read_options(package_options(new URL('..', import.meta.url)));
	const out = compile_file(options, readFileSync(file, 'utf8'), file);
	const code = out?.code ?? '';
	expect(code.match(/\btrustedCache[<(]/g)?.length).toBe(2);
	expect(code).not.toMatch(/[^.\w]cache[<(]/);
});

it('a Valkey write refused before its script runs is a write that kept nothing; another error is not', async () => {
	const caps = {
		ttl: 'native',
		atomicCompare: true,
		consistency: 'strong',
		lagMs: 0,
		maxValueBytes: 1 << 20,
		shared: true
	} as const;
	const refusing = (reply: string) =>
		redis_backend<PageEntry>({
			name: 'test valkey',
			caps,
			run: async () => {
				throw new Error(reply);
			}
		});
	for (const reply of ['OOM command not allowed', 'READONLY replica', 'NOSCRIPT', 'BUSY running'])
		await expect(
			refusing(reply).put('k', leaf, { ttl: 60_000, id: '/a', tags: [] })
		).rejects.toMatchObject({ written: false });
	const lost: unknown = await refusing('ECONNRESET')
		.put('k', leaf, { ttl: 60_000, id: '/a', tags: [] })
		.catch((error: unknown) => error);
	expect(lost).toBeInstanceOf(Error);
	expect((lost as { written?: boolean }).written).toBeUndefined();
});

it('a tier is back-filled only with entries this process wrote, so every back-filled entry is reachable by evict', async () => {
	const near = memory({ maxBytes: 1 << 20 });
	const far = memory({ maxBytes: 1 << 20 });
	const b = tiered([near, far]);
	await far.put('theirs', leaf, { ttl: 60_000, id: '/theirs', tags: [] });
	expect(await b.get('theirs')).not.toBeNull();
	expect(await near.get('theirs')).toBeNull();

	await b.put('ours', leaf, { ttl: 60_000, id: '/ours', tags: ['t'] });
	await near.evict({ ids: ['/ours'] });
	expect(await b.get('ours')).not.toBeNull();
	expect(await near.get('ours')).not.toBeNull();
	expect(await near.evict({ tags: ['t'] })).toEqual(['/ours']);
});

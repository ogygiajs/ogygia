import { scope } from '@ogygia/machine';
import { afterEach, expect, it, vi } from 'vitest';
import { cloudflareKv } from '../src/backends/cloudflare-kv.ts';
import { MEMORY_MAX_VALUE_BYTES } from '../src/backends/memory.ts';
import { h36 } from '../src/hash.ts';
import { redis_backend } from '../src/backends/redis.ts';
import { upstash } from '../src/backends/upstash.ts';
import { valkeyBus } from '../src/backends/valkey.ts';
import { defineBackend, memory, tiered } from '../src/index.ts';
import { backendConformance } from '../src/testing/index.ts';
import type { Backend, BackendCaps, PageEntry, VaryEntry } from '../src/types.ts';
import { fakeKv } from './fake-kv.ts';
import { redisFake } from './redis-fake.ts';

backendConformance(() => memory({ maxBytes: 1 << 20 }));
backendConformance(() => tiered([memory({ maxBytes: 1 << 20 }), memory({ maxBytes: 1 << 20 })]));
backendConformance(() => cloudflareKv(fakeKv()));

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const leaf: VaryEntry<PageEntry> = {
	kind: 'leaf',
	varies: [],
	value: { resource: 'a' } as never,
	build: 'b',
	host: 'h',
	read: 1,
	written: 1,
	expires: 8e15
};

const strong: BackendCaps = {
	ttl: 'native',
	atomicCompare: true,
	consistency: 'strong',
	lagMs: 0,
	maxValueBytes: 1 << 20,
	shared: true
};

const warnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {});

it('memory keeps at most maxBytes, letting the least recently used entries go', async () => {
	const b = memory({ maxBytes: 4_000 });
	const body = 'x'.repeat(1_000);
	for (let i = 0; i < 10; i++)
		await b.put(
			`k${i}`,
			{
				kind: 'leaf',
				varies: [],
				value: { resource: body } as never,
				build: 'b',
				host: 'h',
				read: 1,
				written: 1,
				expires: 8e15
			},
			{ ttl: 60_000, id: `/p${i}`, tags: [] }
		);
	expect(await b.get('k0')).toBeNull();
	expect(await b.get('k9')).not.toBeNull();
});

it('two meta writes back to back to one Workers KV key both land, a write window apart (#153)', async () => {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance']
	});
	const kv = fakeKv();
	const b = cloudflareKv(kv);
	const first = b.meta.put('r.page', '1', { ttl: 60 });
	const second = b.meta.put('r.page', '2', { ttl: 60 });
	await vi.advanceTimersByTimeAsync(5_000);
	expect(await first).toBe(true);
	expect(await second).toBe(true);
	expect(await b.meta.get('r.page')).toBe('2');
});

it('a Workers KV entry put another writer just made answers false, not a fault', async () => {
	const kv = fakeKv();
	const b = cloudflareKv(kv);
	const e = {
		kind: 'leaf',
		varies: [],
		value: { resource: 'a' } as never,
		build: 'b',
		host: 'h',
		read: 1,
		written: 1,
		expires: 8e15
	} as const;
	expect(await b.put('k', e, { ttl: 60_000, id: '/a', tags: [] })).toBe(true);
	expect(await b.put('k', e, { ttl: 60_000, id: '/a', tags: [] })).toBe(false);
});

it('a Workers KV entry or meta record that does not parse reads as none, is evicted by its id, and is no store failure', async () => {
	const warn = warnings();
	const kv = fakeKv();
	const b = cloudflareKv(kv);
	await kv.put('og:e:k', '{not json');
	await kv.put(`og:i:/a\0${h36('k')}`, 'k');
	await kv.put('og:m:r.page', '{not json');
	expect(await b.get('k')).toBeNull();
	expect(await b.meta.get('r.page')).toBeNull();
	expect(await b.evict({ ids: ['/a'] })).toEqual([]);
	expect(await kv.get('og:e:k', 'text')).toBeNull();
	expect(warn).not.toHaveBeenCalled();
});

it('a Workers KV meta write refused with a 4xx is a write that kept nothing, never tried again', async () => {
	const kv = fakeKv();
	let tries = 0;
	const refusing = {
		...kv,
		async put(): Promise<void> {
			tries++;
			throw Object.assign(new Error('403 Forbidden'), { status: 403 });
		}
	};
	await expect(cloudflareKv(refusing).meta.put('r.page', 'x', { ttl: 60 })).rejects.toMatchObject({
		written: false
	});
	expect(tries).toBe(1);
});

it('a backend whose caps cannot be right fails at definition, naming why', () => {
	const b = memory({ maxBytes: 1 << 20 });
	expect(() =>
		defineBackend({ ...b, name: 'odd', caps: { ...b.caps, consistency: 'eventual', lagMs: 0 } })
	).toThrow(/eventual backend may lag[\s\S]*postrender_backend_caps_invalid/);
});

it('a backend read that throws is a miss, said once', async () => {
	const warn = warnings();
	const b = memory({ maxBytes: 1 << 20 });
	const down = defineBackend<PageEntry>({
		...b,
		name: 'down',
		get: async () => {
			throw new Error('connection reset');
		}
	});
	expect(await down.get('k')).toBeNull();
	expect(await down.get('k')).toBeNull();
	const said = warn.mock.calls
		.map((c) => String(c[0]))
		.filter((l) => l.includes('postrender_store_failed'));
	expect(said).toHaveLength(1);
});

it('a memory entry over the largest value it keeps is a write that kept nothing', async () => {
	const b = memory({ maxBytes: 64 * 1024 * 1024 });
	const huge = { ...leaf, value: { resource: 'x'.repeat(MEMORY_MAX_VALUE_BYTES + 1) } as never };
	await expect(b.put('k', huge, { ttl: 60_000, id: '/a', tags: [] })).rejects.toMatchObject({
		written: false
	});
	expect(await b.get('k')).toBeNull();
});

it('a Valkey entry that does not parse reads as none, and is no store failure', async () => {
	const warn = warnings();
	const fake = redisFake(() => Date.now());
	const b = redis_backend<PageEntry>({ name: 'test valkey', run: fake.run, caps: strong });
	fake.set('{og}:e:k', '{not json', 60_000);
	expect(await b.get('k')).toBeNull();
	expect(warn).not.toHaveBeenCalled();
});

it('tiered() with no backend fails at once, naming the fix', () => {
	expect(() => tiered([])).toThrow(/give at least one backend/);
});

it('a near tier that fails a write or a back-fill is said, and the page is still kept and read from the far one', async () => {
	const warn = warnings();
	const far = memory({ maxBytes: 1 << 20 });
	const broken: Backend<PageEntry> = defineBackend<PageEntry>({
		...memory<PageEntry>({ maxBytes: 1 << 20 }),
		name: 'near',
		caps: { ...far.caps, shared: false },
		get: async () => null,
		put: async () => {
			throw new Error('near is full');
		}
	});
	const b = tiered([broken, far]);
	expect(await b.put('k', leaf, { ttl: 60_000, id: '/a', tags: [] })).toBe(true);
	expect(await b.get('k')).not.toBeNull();
	const said = warn.mock.calls.map((c) => String(c[0])).join('\n');
	expect(said).toContain('backend tiered near: put failed');
	expect(said).toContain('backend tiered near: fill failed');
});

it('an Upstash error reply, or an answer that is not ok, fails the call with its status', async () => {
	const answer = (status: number, body: string) =>
		upstash({
			url: 'https://db.example.com/',
			token: 't',
			fetch: (async () => new Response(body, { status })) as typeof fetch
		});
	await expect(
		answer(400, JSON.stringify({ error: 'ERR wrong number of arguments' })).meta.put('k', 'v', {
			ttl: 60
		})
	).rejects.toMatchObject({
		name: 'UpstashError',
		status: 400,
		message: 'ERR wrong number of arguments'
	});
	await expect(
		answer(502, '<html>bad gateway</html>').meta.put('k', 'v', { ttl: 60 })
	).rejects.toMatchObject({
		name: 'UpstashError',
		status: 502,
		message: 'upstash answered 502'
	});
});

it('a Valkey bus that cannot subscribe is said, and one whose unsubscribe fails on close leaves nothing unhandled', async () => {
	const warn = warnings();
	const failing = valkeyBus(
		{
			publish: async () => 0,
			duplicate: () => ({
				subscribe: async () => {
					throw new Error('NOAUTH');
				}
			})
		},
		{ name: 'app' }
	);
	const a = scope();
	failing.subscribe(() => {}, a);
	await vi.waitFor(() =>
		expect(warn.mock.calls.flat().map(String).join('\n')).toContain('postrender_store_failed')
	);
	a.close();

	let quit = false;
	const closing = valkeyBus(
		{
			publish: async () => 0,
			duplicate: () => ({
				subscribe: async () => 1,
				on: () => undefined,
				unsubscribe: async () => {
					throw new Error('connection closed');
				},
				quit: async () => {
					quit = true;
				}
			})
		},
		{ name: 'app' }
	);
	const b = scope();
	closing.subscribe(() => {}, b);
	b.close();
	await new Promise((r) => setTimeout(r, 10));
	expect(quit).toBe(false);
});

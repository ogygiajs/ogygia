import { afterEach, expect, it, vi } from 'vitest';
import { cloudflareKv } from '../src/backends/cloudflare-kv.ts';
import { memory, tiered } from '../src/index.ts';
import { backendConformance } from '../src/testing/index.ts';
import { fakeKv } from './fake-kv.ts';

backendConformance(() => memory({ maxBytes: 1 << 20 }));
backendConformance(() => tiered([memory({ maxBytes: 1 << 20 }), memory({ maxBytes: 1 << 20 })]));
backendConformance(() => cloudflareKv(fakeKv()));

afterEach(() => {
	vi.useRealTimers();
});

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

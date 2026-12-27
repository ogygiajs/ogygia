// A clear by tag on the backend Valkey and Upstash share (src/backends/redis.ts) reaches exactly the
// pages whose stored copy carries that tag (#3086), over the in-memory server (test/redis-fake.ts).
import { expect, it } from 'vitest';
import { redis_backend } from '../src/backends/redis.ts';
import type { Backend, PageEntry, VaryEntry } from '../src/types.ts';
import { redisFake } from './redis-fake.ts';

function setup(): { b: Backend<PageEntry>; later: (ms: number) => void } {
	let t = Date.UTC(2026, 0, 1);
	const fake = redisFake(() => t);
	const b = redis_backend<PageEntry>({
		name: 'test valkey',
		run: fake.run,
		caps: {
			ttl: 'native',
			atomicCompare: true,
			consistency: 'strong',
			lagMs: 0,
			maxValueBytes: 1 << 20,
			shared: true
		},
		now: () => t
	});
	return {
		b,
		later: (ms) => {
			t += ms;
		}
	};
}

const entry = (): VaryEntry<PageEntry> => ({
	kind: 'leaf',
	varies: [],
	value: { resource: 'a' } as never,
	build: 'b',
	host: 'h',
	read: 1,
	written: 1,
	expires: 8e15
});

const put = (b: Backend<PageEntry>, id: string, tags: string[], ttl = 60_000) =>
	b.put(`k${id}`, entry(), { ttl, id, tags });

it('a clear by tag on Valkey and Upstash clears no page whose stored render stopped reading that source', async () => {
	const { b } = setup();
	await put(b, '/a/', ['t']);
	await b.evict({ ids: ['/a/'] });
	await put(b, '/a/', ['u']);
	await put(b, '/b/', ['t']);
	await put(b, '/b/', ['u']);
	await put(b, '/c/', ['t']);
	await put(b, '/c/', []);
	expect(await b.evict({ tags: ['t'] })).toEqual([]);
	expect(await b.get('k/a/')).not.toBeNull();
	expect(await b.get('k/b/')).not.toBeNull();
	expect(await b.get('k/c/')).not.toBeNull();
	expect([...(await b.evict({ tags: ['u'] }))].sort()).toEqual(['/a/', '/b/']);
	expect(await b.get('k/c/')).not.toBeNull();
});

it('a page stored again on Valkey and Upstash after it expired is cleared by no source only its expired copy read', async () => {
	const { b, later } = setup();
	await put(b, '/a/', ['t'], 1_000);
	await put(b, '/b/', ['t']);
	later(1_100);
	await put(b, '/a/', ['u']);
	await put(b, '/c/', ['t'], 1_000);
	await put(b, '/d/', ['t']);
	later(1_100);
	await put(b, '/c/', []);
	expect([...(await b.evict({ tags: ['t'] }))].sort()).toEqual(['/b/', '/d/']);
	expect(await b.get('k/a/')).not.toBeNull();
	expect(await b.get('k/c/')).not.toBeNull();
});

it('a clear by id on Valkey and Upstash still clears every copy filed under the id', async () => {
	const { b } = setup();
	await put(b, '/a/', ['t']);
	expect(await b.evict({ ids: ['/a/'] })).toEqual(['/a/']);
	expect(await b.get('k/a/')).toBeNull();
});

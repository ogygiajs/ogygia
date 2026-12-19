/**
 * The tier-1 memory store is bounded by BYTES first, entries second (a stored page can be multi-MB;
 * a count alone bounds nothing).
 */
import { describe, it, expect } from 'vitest';
import { MemoryStore, tag_index_size } from '../src/memory-store.ts';

describe('postrender memory store is byte-bounded', () => {
	it('a run of multi-MB pages stays under the budget; the newest survive', async () => {
		const store = new MemoryStore(1000, 5_000_000);
		const html = `<html>${'y'.repeat(2_000_000)}</html>`;
		for (let i = 0; i < 6; i++) {
			await store.put(`/p${i}/`, { kind: 'page', html, headers: {}, created: 0 }, { ttl: 60 });
		}
		expect(await store.size!()).toBe(2);
		expect(await store.get('/p5/')).not.toBeNull();
		expect(await store.get('/p0/')).toBeNull();
	});

	it('redirects are cheap entries: a thousand of them fit', async () => {
		const store = new MemoryStore(1000, 5_000_000);
		for (let i = 0; i < 1000; i++) {
			await store.put(
				`/r${i}`,
				{ kind: 'redirect', status: 301, location: '/x', created: 0 },
				{ ttl: 60 }
			);
		}
		expect(await store.size!()).toBe(1000);
	});
});

describe('postrender memory store keeps its tag index to live entries', () => {
	const page = { kind: 'page' as const, html: '<p>x</p>', headers: {}, created: 0 };

	it('the tag index stays bounded by live entries', async () => {
		const store = new MemoryStore(10);
		for (let i = 0; i < 1000; i++) {
			await store.put(`/p${i}/`, page, { ttl: 60, tags: [`src:${i}`] });
		}
		expect(await store.size!()).toBe(10);
		expect(tag_index_size(store)).toBe(10);
	});

	it('a page re-put without a tag is not evicted by that old tag', async () => {
		const store = new MemoryStore();
		await store.put('/a', page, { ttl: 60, tags: ['src:old'] });
		await store.put('/a', page, { ttl: 60, tags: ['src:new'] });
		expect(await store.evictByTag('src:old')).toEqual([]);
		expect(await store.get('/a')).not.toBeNull();
		expect(tag_index_size(store)).toBe(1);
		expect(await store.evictByTag('src:new')).toEqual(['/a']);
	});

	it('LRU-evicted entries leave no tag membership', async () => {
		const store = new MemoryStore(2);
		await store.put('/a', page, { ttl: 60, tags: ['shared', 'only-a'] });
		await store.put('/b', page, { ttl: 60, tags: ['shared'] });
		await store.put('/c', page, { ttl: 60, tags: ['shared'] });
		expect(await store.get('/a')).toBeNull();
		expect(tag_index_size(store)).toBe(1);
		await store.put('/a', page, { ttl: 60 });
		expect(await store.evictByTag('shared')).toEqual(['/c']);
		expect(await store.get('/a')).not.toBeNull();
	});

	it('a page too big for the budget leaves no tag behind', async () => {
		const store = new MemoryStore(10, 100);
		const big = { ...page, html: `<p>${'z'.repeat(1000)}</p>` };
		await store.put('/big', big, { ttl: 60, tags: ['t'] });
		expect(await store.get('/big')).toBeNull();
		expect(tag_index_size(store)).toBe(0);
		expect(await store.evictByTag('t')).toEqual([]);
	});
});

/**
 * The tier-1 memory store's tag index (memory-store.ts): n tagged puts on a store that holds a
 * tenth of them, re-puts under new tags, then a tag eviction. Each put, LRU eviction and evicted
 * tag costs work in the tags of one key, and the index ends as small as the live pages.
 */
import { bench } from '@bench/heisenbench/bench';
import { MemoryStore, tag_index_size } from '../src/memory-store.ts';
import type { PostrenderEntry } from '../src/types.ts';

const page: PostrenderEntry = { kind: 'page', html: '<p>x</p>', headers: {}, created: 0 };

bench(
	'postrender memory store: n tagged puts on a store of n/10, re-puts, a tag eviction',
	async ({ n }) => {
		const store = new MemoryStore(Math.max(1, n / 10));
		for (let i = 0; i < n; i++) {
			await store.put(`/p/${i}`, page, { ttl: 60, tags: [`src:${i}`, 'all'] });
		}
		for (let i = n - 5; i < n; i++) {
			await store.put(`/p/${i}`, page, { ttl: 60, tags: [`src:new:${i}`] });
		}
		const evicted = await store.evictByTag('all');
		return evicted.length + tag_index_size(store);
	},
	{ setup: () => ({ n: 100 }), scale: (_ctx, k) => ({ n: 100 * k }) }
);

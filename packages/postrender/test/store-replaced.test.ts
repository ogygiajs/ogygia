// A new postrender.handle() made while calls to its store are out: a dev re-run of hooks.server.ts,
// which keeps the store module (the same store object), or one given another store.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryStore } from '../src/memory-store.ts';
import {
	install,
	reset_for_tests,
	store_render,
	store_hit,
	enter_flight,
	evict_tags,
	invalidate_tags,
	self_evict
} from '../src/registry.ts';
import type { PostrenderEntry } from '../src/types.ts';

const page = (html: string): PostrenderEntry => ({
	kind: 'page',
	html,
	headers: {},
	created: Date.now()
});
const html = (e: PostrenderEntry | null) => (e && e.kind === 'page' ? e.html : null);

describe('a new postrender.handle() made while store calls are out', () => {
	beforeEach(() => reset_for_tests());
	afterEach(() => {
		reset_for_tests();
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('a post that began before the hooks re-ran with the same store still evicts its page (#3202)', async () => {
		const store = new MemoryStore();
		await store.put('/p/', page('before-post'), { ttl: 60 });
		const old = install({ store });
		install({ store }); // hooks.server.ts re-ran; the store module did not
		await self_evict(old, '/p/');
		expect(html(await store.get('/p/'))).toBeNull();
	});

	it('a post whose first try failed is tried again after the hooks re-ran with the same store (#3202)', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		await store.put('/p/', page('before-post'), { ttl: 60 });
		const evict = store.evict.bind(store);
		let tries = 0;
		store.evict = (k: string) => (++tries === 1 ? Promise.reject(new Error('blip')) : evict(k));
		const old = install({ store });
		const posted = self_evict(old, '/p/');
		await vi.advanceTimersByTimeAsync(5); // try 1 failed, waiting its backoff
		install({ store });
		await vi.advanceTimersByTimeAsync(3000);
		await posted;
		expect(tries).toBe(2);
		expect(html(await store.get('/p/'))).toBeNull();
	});

	it('a GET after the hooks re-ran with the same store is not served the page a stale render wrote before a clear (#3202)', async () => {
		const store = new MemoryStore();
		const old = install({ store });
		let land!: () => void;
		const put = store.put.bind(store);
		store.put = (k, e, o) =>
			new Promise<void>((r) => (land = () => r(put(k, e, o)))) as Promise<void>;
		let evicted!: () => void;
		const evict = store.evict.bind(store);
		store.evict = (k: string) => new Promise<void>((r) => (evicted = () => r(evict(k))));
		const f = enter_flight('/p/');
		if (!('opened' in f)) throw new Error('no flight');
		const rendered = store_render(
			old,
			'/p/',
			page('pre-clear'),
			{ ttl: 60, tags: ['t'] },
			f.opened
		);
		await invalidate_tags(['t'], old); // the flight goes stale; the put is still out
		land();
		await new Promise((r) => setTimeout(r, 5)); // the put landed, its take-back is out
		const now = install({ store }); // hooks re-ran
		const hit = html(await store_hit(now, '/p/'));
		evicted();
		await rendered;
		f.opened.settle({ stored: null });
		expect(hit).toBeNull();
	});

	it('a tag clear cut short by a new handle with another store does not answer that every tag was evicted (#287, #3202)', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		store.evictByTag = () =>
			new Promise<string[]>((_, no) => setTimeout(() => no(new Error('down')), 20));
		const old = install({ store });
		const thaw = evict_tags(['t'], old);
		install({ store: new MemoryStore() });
		const { failed } = await thaw;
		expect(failed.length).toBe(1);
	});
});

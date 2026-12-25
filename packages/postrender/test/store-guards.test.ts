// What postrender holds against the store while a store effect is unconfirmed: a GET is not served
// a copy from before an invalidation, a render stores nothing an evict still out may take back,
// and every hold and every wait ends (the store's ok, a 2 s wait, the TTL).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MemoryStore } from '../src/memory-store.ts';
import {
	install,
	reset_for_tests,
	store_get,
	store_render,
	store_hit,
	enter_flight,
	evict_tags,
	invalidate,
	invalidateWhere,
	invalidate_tags,
	self_evict,
	guards_for_tests,
	type Flight,
	type Runtime
} from '../src/registry.ts';
import type { PostrenderEntry, PostrenderStore } from '../src/types.ts';

const TTL = 60;
/** The deadline of an invalidation's hold with no server set up: the longest TTL a page can have. */
const MAX_TTL = 86_400;
const page = (html: string): PostrenderEntry => ({
	kind: 'page',
	html,
	headers: { 'content-type': 'text/html' },
	created: Date.now()
});
const html = (e: PostrenderEntry | null) => (e?.kind === 'page' ? e.html : null);
const never = <T>() => new Promise<T>(() => {});
const refuse = async (): Promise<never> => {
	throw new Error('ERR connection reset');
};
/** A second client object on the same `backend`: another connection to one shared store. */
const client = (backend: MemoryStore): PostrenderStore => ({
	get: (k) => backend.get(k),
	put: (k, e, o) => backend.put(k, e, o),
	evict: (k) => backend.evict(k),
	evictWhere: (f) => backend.evictWhere(f),
	evictByTag: (t) => backend.evictByTag(t)
});
const open = (key: string): Flight => {
	const f = enter_flight(key);
	if (!('opened' in f)) throw new Error(`a flight is already out for ${key}`);
	return f.opened;
};
/** A render of `key` that ends now: how its page was kept. */
const render = async (runtime: Runtime, key: string, h: string, ttl = TTL) => {
	const f = open(key);
	const kept = await store_render(runtime, key, page(h), { ttl, tags: ['s:t'] }, f);
	f.settle({ stored: null });
	return kept;
};
const served = async (runtime: Runtime, key: string) => html(await store_hit(runtime, key));
/** What a race against a wait says when the wait is still out. */
const still_waiting = () => Promise.resolve().then(() => 'still waiting');

describe('store guards', () => {
	let warn: ReturnType<typeof vi.spyOn>;
	const warned = (): string[] => warn.mock.calls.map((c: unknown[]) => String(c[0]));
	beforeEach(() => {
		reset_for_tests();
		vi.useFakeTimers();
		vi.setSystemTime(1_000_000);
		warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	});
	afterEach(() => {
		warn.mockRestore();
		vi.useRealTimers();
		reset_for_tests();
	});

	describe('a post whose evict is given up (#3200)', () => {
		it('the GET after a post is not served the page from before it while the post’s given-up evict is still out (#3200)', async () => {
			const store = new MemoryStore();
			const land = Promise.withResolvers<void>();
			const evict = store.evict.bind(store);
			store.evict = async (key) => {
				await land.promise;
				await evict(key);
			};
			const runtime = install({ store });
			await store.put('/p/', page('before'), { ttl: TTL });
			const post = self_evict(runtime, '/p/');
			await vi.advanceTimersByTimeAsync(2_100); // the evict's 2 s are up: given up, and said
			await post; // the post answers: its redirect's GET follows
			const said = warned().some((m) => m.includes('postrender_store_failed'));
			const while_out = await served(runtime, '/p/');
			land.resolve();
			await vi.advanceTimersByTimeAsync(10);
			expect([said, while_out, await served(runtime, '/p/')]).toEqual([true, null, null]);
		});

		it('the GET after a post whose evict the store refused on every try is not served the page from before it (#3200)', async () => {
			const store = new MemoryStore();
			store.evict = refuse;
			const runtime = install({ store });
			await store.put('/p/', page('before'), { ttl: TTL });
			const post = self_evict(runtime, '/p/');
			await vi.advanceTimersByTimeAsync(2_100);
			await post;
			expect([await served(runtime, '/p/'), html(await store.get('/p/'))]).toEqual([
				null,
				'before'
			]);
		});
	});

	describe('a stale render’s take-back refused on every try (#3201)', () => {
		/**
		 * A store that refuses every evict, and a render of `/p/` that a clear of its tag made stale
		 * while its put was out: the put lands the page from before the clear, and its take-back is
		 * refused on each of its 3 tries.
		 */
		const refused_take_back = async () => {
			const store = new MemoryStore();
			const landing = Promise.withResolvers<void>();
			store.evict = refuse;
			const put = store.put.bind(store);
			let first = true;
			store.put = async (key, entry, options) => {
				if (first) {
					first = false;
					await landing.promise;
				}
				await put(key, entry, options);
			};
			const runtime = install({ store });
			const flight = open('/p/');
			const write = store_render(
				runtime,
				'/p/',
				page('before'),
				{ ttl: TTL, tags: ['s:t'] },
				flight
			);
			vi.advanceTimersByTime(5);
			await invalidate_tags(['s:t'], runtime);
			landing.resolve();
			await vi.advanceTimersByTimeAsync(2_100); // all 3 tries refused: given up, and said
			const kept = await write;
			flight.settle({ stored: null });
			return { runtime, kept };
		};

		it('a GET after a clear is not served the page from before it when that page’s take-back is refused on every try (#3201)', async () => {
			const { runtime, kept } = await refused_take_back();
			const said = warned().some((m) => m.includes('postrender_store_failed'));
			const still_stored = html(await store_get(runtime, '/p/'));
			expect([kept, said, still_stored, await served(runtime, '/p/')]).toEqual([
				'not-kept',
				true,
				'before',
				null
			]);
		});

		it('a fresh render after a refused take-back is stored and served at once; the page from before the clear is not', async () => {
			const { runtime } = await refused_take_back();
			const fresh = await render(runtime, '/p/', 'fresh');
			expect([fresh, await served(runtime, '/p/')]).toEqual(['kept', 'fresh']);
		});
	});

	describe('every hold and every wait ends (#3202)', () => {
		it('a post whose evict never answers stops holding its page once the TTL passed (#3202)', async () => {
			const store = new MemoryStore();
			store.evict = never;
			const runtime = install({ store });
			const post = self_evict(runtime, '/p/');
			await vi.advanceTimersByTimeAsync(2_100);
			await post;
			const during = await render(runtime, '/p/', 'during');
			await vi.advanceTimersByTimeAsync(MAX_TTL * 1000);
			const after = await render(runtime, '/p/', 'after');
			expect([during, after, await served(runtime, '/p/')]).toEqual(['evict-out', 'kept', 'after']);
		});

		it('a stale render’s take-back that never answers stops holding its page once the page’s TTL passed (#3202)', async () => {
			const store = new MemoryStore();
			const landing = Promise.withResolvers<void>();
			const put = store.put.bind(store);
			store.put = async (k, e, o) => {
				await landing.promise;
				await put(k, e, o);
			};
			store.evict = never;
			const runtime = install({ store });
			const flight = open('/p/');
			const write = store_render(
				runtime,
				'/p/',
				page('before'),
				{ ttl: TTL, tags: ['s:t'] },
				flight
			);
			await invalidate_tags(['s:t'], runtime);
			landing.resolve();
			await vi.advanceTimersByTimeAsync(2_100);
			await write;
			flight.settle({ stored: null });
			store.put = put;
			const during = await render(runtime, '/p/', 'during');
			await vi.advanceTimersByTimeAsync(TTL * 1000);
			const after = await render(runtime, '/p/', 'after');
			expect([during, after, await served(runtime, '/p/')]).toEqual(['evict-out', 'kept', 'after']);
		});

		it('a clear by tag on a store that never answers settles at 2 s, the tag said failed (#3202)', async () => {
			const store = new MemoryStore();
			store.evictByTag = never;
			const runtime = install({ store });
			const cleared = evict_tags(['s:t'], runtime).then(({ failed }) => failed.length);
			await vi.advanceTimersByTimeAsync(2_100);
			expect([
				await Promise.race([cleared, still_waiting()]),
				warned().some((m) => m.includes('postrender_tag_evict_failed'))
			]).toEqual([1, true]);
		});

		it('a clear by URL or by prefix on a store that never answers settles at 2 s, said failed (#3202)', async () => {
			const store = new MemoryStore();
			store.evict = never;
			store.evictWhere = never;
			install({ store });
			const by_url = invalidate('/p/').then(() => 'settled');
			const by_prefix = invalidateWhere({ prefix: '/docs/' }).then(() => 'settled');
			await vi.advanceTimersByTimeAsync(2_100);
			expect([
				await Promise.race([by_url, still_waiting()]),
				await Promise.race([by_prefix, still_waiting()]),
				warned().filter((m) => m.includes('postrender_fanout_failed')).length
			]).toEqual(['settled', 'settled', 2]);
		});

		it('2000 posts whose evicts never answer hold nothing once the TTL passed (#3202)', async () => {
			const store = new MemoryStore();
			store.evict = never;
			const runtime = install({ store });
			for (let i = 0; i < 2000; i++) void self_evict(runtime, `/k${i}/`);
			await vi.advanceTimersByTimeAsync(2_100);
			const during = await render(runtime, '/k7/', 'x');
			await vi.advanceTimersByTimeAsync(MAX_TTL * 1000);
			expect([during, await render(runtime, '/k7/', 'y')]).toEqual(['evict-out', 'kept']);
		});
	});

	describe('a clear the store did not confirm', () => {
		it('a GET after a clear whose evict the store refused is not served the page from before it, and a fresh render is stored and served', async () => {
			const store = new MemoryStore();
			const runtime = install({ store });
			await store.put('/p/', page('before'), { ttl: TTL });
			vi.advanceTimersByTime(5);
			store.evict = refuse;
			await invalidate('/p/');
			const after = await served(runtime, '/p/');
			vi.advanceTimersByTime(5);
			const fresh = await render(runtime, '/p/', 'fresh');
			expect([after, fresh, await served(runtime, '/p/')]).toEqual([null, 'kept', 'fresh']);
		});

		it('a GET after a clear by tag whose evict the store refused is not served the page from before it', async () => {
			const store = new MemoryStore();
			const runtime = install({ store });
			await store.put('/p/', page('before'), { ttl: TTL, tags: ['s:t'] });
			store.evictByTag = refuse;
			const { failed } = await evict_tags(['s:t'], runtime);
			expect([failed.length, await served(runtime, '/p/')]).toEqual([1, null]);
		});

		it('a clear by tag the store refused hides every page stored before it, not only that tag’s pages, and a fresh render of one is served', async () => {
			const store = new MemoryStore();
			const runtime = install({ store });
			await store.put('/x/', page('x'), { ttl: TTL, tags: ['a'] });
			await store.put('/other/', page('other'), { ttl: TTL, tags: ['b'] });
			vi.setSystemTime(1_000_010);
			store.evictByTag = refuse;
			await evict_tags(['a'], runtime);
			const hidden = [await served(runtime, '/x/'), await served(runtime, '/other/')];
			vi.setSystemTime(1_000_020);
			const kept = await render(runtime, '/other/', 'other again');
			expect([hidden, kept, await served(runtime, '/other/')]).toEqual([
				[null, null],
				'kept',
				'other again'
			]);
		});

		it('a failed put whose take-back is refused, then a refused clear of its page: the GET after the clear is not served that page', async () => {
			const store = new MemoryStore();
			const runtime = install({ store });
			const put = store.put.bind(store);
			store.put = async (k, e, o) => {
				await put(k, e, o); // it lands, then the reply is lost
				throw new Error('reply lost');
			};
			store.evict = refuse;
			const kept = await render(runtime, '/p/', 'partial');
			await vi.advanceTimersByTimeAsync(2_100); // its take-back is given up
			vi.advanceTimersByTime(5);
			store.evictByTag = refuse;
			await invalidate_tags(['s:t'], runtime);
			expect([kept, await served(runtime, '/p/')]).toEqual(['not-kept', null]);
		});
	});

	describe('a GET while an invalidation is out, before it answers, may get either copy', () => {
		it('a GET during a clear’s evict, before the clear answers, is a hit', async () => {
			const store = new MemoryStore();
			const runtime = install({ store });
			await store.put('/p/', page('before'), { ttl: TTL, tags: ['s:t'] });
			const land = Promise.withResolvers<void>();
			const by_tag = store.evictByTag.bind(store);
			store.evictByTag = async (t) => {
				await land.promise;
				return by_tag(t);
			};
			const cleared = invalidate_tags(['s:t'], runtime);
			const during = await served(runtime, '/p/');
			land.resolve();
			await cleared;
			expect([during, await served(runtime, '/p/')]).toEqual(['before', null]);
		});

		it('a GET during a post’s evict, before the post answers, is a hit', async () => {
			const store = new MemoryStore();
			const runtime = install({ store });
			await store.put('/p/', page('before'), { ttl: TTL });
			const land = Promise.withResolvers<void>();
			const evict = store.evict.bind(store);
			store.evict = async (k) => {
				await land.promise;
				await evict(k);
			};
			const post = self_evict(runtime, '/p/');
			const during = await served(runtime, '/p/');
			land.resolve();
			await post;
			expect([during, await served(runtime, '/p/')]).toEqual(['before', null]);
		});

		it('a GET between a post’s refused try and the next one, before the post answers, is a hit', async () => {
			const store = new MemoryStore();
			const runtime = install({ store });
			await store.put('/p/', page('before'), { ttl: TTL });
			const evict = store.evict.bind(store);
			let tries = 0;
			store.evict = (k) => (++tries === 1 ? refuse() : evict(k));
			const post = self_evict(runtime, '/p/');
			await vi.advanceTimersByTimeAsync(1); // try 1 refused, waiting its backoff
			const during = await served(runtime, '/p/');
			await vi.advanceTimersByTimeAsync(2_000);
			await post;
			expect([tries, during, await served(runtime, '/p/')]).toEqual([2, 'before', null]);
		});
	});

	it('a stale render’s put that lands after its flight settled is not served after the clear', async () => {
		const backend = new MemoryStore();
		const a = client(backend);
		let land!: () => void;
		a.put = (k, e, o) => new Promise<void>((r) => (land = () => r(backend.put(k, e, o))));
		const old = install({ store: a });
		const f = open('/p/');
		const rendered = store_render(old, '/p/', page('before'), { ttl: TTL, tags: ['s:t'] }, f);
		vi.advanceTimersByTime(5);
		await invalidate_tags(['s:t'], old);
		const now = install({ store: client(backend) });
		f.settle({ stored: null }); // the request's flight settles before the put lands
		land();
		await vi.advanceTimersByTimeAsync(10);
		expect([await rendered, await served(now, '/p/')]).toEqual(['not-kept', null]);
	});

	describe('what a guard costs', () => {
		it('renders while the store refuses every put and evict leave no guard once their take-backs are given up', async () => {
			const store = new MemoryStore();
			store.put = refuse;
			store.evict = refuse;
			const runtime = install({ store });
			const kept: string[] = [];
			for (let i = 0; i < 200; i++) kept.push(await render(runtime, `/r${i}/`, 'x', MAX_TTL));
			await vi.advanceTimersByTimeAsync(2_600); // every take-back's 3 tries refused: given up
			expect([new Set(kept), guards_for_tests()]).toEqual([new Set(['not-kept']), 0]);
		});

		it('a clear of three tags on a store that never answers settles at 2 s, not 2 s per tag', async () => {
			const store = new MemoryStore();
			store.evictByTag = never;
			const runtime = install({ store });
			const cleared = evict_tags(['a', 'b', 'c'], runtime).then(({ failed }) => failed.length);
			await vi.advanceTimersByTimeAsync(2_100);
			expect(await Promise.race([cleared, still_waiting()])).toBe(3);
		});
	});
});

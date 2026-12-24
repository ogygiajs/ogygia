// og.source() receipts, as postrender uses them: the reverse index (invalidate-by-fn → evictByTag →
// edge url purges), and the three BYO store/edge adapters added for it (upstash REST, cloudflare
// purge, cloudflare KV sentinel-key tag index). The macro + runtime themselves are core's
// (packages/core/test/source.test.ts).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
	__og_source,
	fingerprint_args,
	source_tag,
	set_source_recorder
} from '../../core/src/source.ts';
import {
	install,
	reset_for_tests,
	store_put,
	store_get,
	store_render,
	enter_flight,
	invalidate,
	invalidate_tags,
	type Flight
} from '../src/registry.ts';
import { MemoryStore } from '../src/memory-store.ts';
import { UpstashStore } from '../src/adapters/upstash.ts';
import { TICKET, new_ticket, type Ticketed } from '../src/ticket.ts';
import { PUT_SCRIPT, TAKE_TAG_SCRIPT } from '../src/adapters/tag-index.ts';
import { eval_args, run_script, type Call } from './lua-fake.ts';
import { CloudflareEdge } from '../src/adapters/cloudflare.ts';
import { CloudflareKvStore, type KvNamespaceLike } from '../src/adapters/cloudflare-kv.ts';
import type { PostrenderEntry, EdgeAdapter } from '../src/types.ts';

const page_entry = (): PostrenderEntry => ({
	kind: 'page',
	html: '<html>x</html>',
	headers: { 'content-type': 'text/html' },
	created: Date.now()
});

// ── the reverse index end to end (registry + memory store + edges) ─────────────────────────────

describe('invalidate(fn, args) — the reverse index', () => {
	beforeEach(() => reset_for_tests());
	afterEach(() => {
		reset_for_tests();
		set_source_recorder(null);
	});

	it('evicts exactly the consuming keys and purges them at every edge', async () => {
		const purged: string[] = [];
		const edge: EdgeAdapter = {
			name: 'e',
			headers: () => ({}),
			purgeUrl: async (url) => void purged.push(url),
			purgeWhere: async () => {}
		};
		const runtime = install({ store: new MemoryStore(), edge: [edge] });
		const fn = __og_source('lib/cms.ts#read', (slug: string) => slug);
		const tag = source_tag('lib/cms.ts#read', fingerprint_args(['promo']));
		await store_put(runtime, '/fr/fr/a', page_entry(), { ttl: 60, tags: [tag] });
		await store_put(runtime, '/en/us/b', page_entry(), { ttl: 60, tags: [tag] });
		await store_put(runtime, '/bystander', page_entry(), { ttl: 60 });

		await invalidate(fn, ['promo']);
		expect(await store_get(runtime, '/fr/fr/a')).toBeNull();
		expect(await store_get(runtime, '/en/us/b')).toBeNull();
		expect(await store_get(runtime, '/bystander')).not.toBeNull();
		expect(purged.sort()).toEqual(['/en/us/b', '/fr/fr/a']);
	});

	it('throws the macro-law error on an unstamped function', async () => {
		await expect(invalidate((() => 0) as never, [])).rejects.toThrow(/not a declared source/);
	});
});

// ── the BYO adapters ───────────────────────────────────────────────────────────────────────────

describe('upstash store (REST command shapes)', () => {
	const calls: unknown[][] = [];
	let ats = new Map<string, number>();
	/** Seconds until `key` expires, as its last `PEXPIREAT` set it. */
	const left = (key: string) => Math.round((ats.get(key)! - Date.now()) / 1000);
	beforeEach(() => {
		calls.length = 0;
		const results = new Map<string, string>();
		ats = new Map<string, number>();
		vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
			const parts = JSON.parse(String(init?.body)) as string[];
			calls.push(parts);
			let result: unknown = 'OK';
			if (parts[0] === 'GET') result = results.get(parts[1]) ?? null;
			if (parts[0] === 'SET') results.set(parts[1], parts[2]);
			if (parts[0] === 'SMEMBERS') result = ['/fr/fr/a'];
			if (parts[0] === 'SCAN') result = ['0', []];
			const call: Call = (cmd, k, ...a) => {
				if (cmd === 'SET') results.set(k, a[0]);
				if (cmd === 'DEL') results.delete(k);
				if (cmd === 'SMEMBERS') return ['/fr/fr/a'];
				if (cmd === 'EXISTS') return 0;
				if (cmd === 'PTTL') return ats.has(k) ? ats.get(k)! - Date.now() : -1;
				if (cmd === 'PEXPIREAT') ats.set(k, Number(a[0]));
				return 1;
			};
			if (parts[0] === 'EVAL') {
				const { keys, args } = eval_args(parts.slice(2));
				result = run_script(call, parts[1], keys, args);
			}
			return new Response(JSON.stringify({ result }), { status: 200 });
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('speaks the REST protocol: one EVAL per put and one per tag eviction, its pages included', async () => {
		const store = new UpstashStore({ url: 'https://x.upstash.io', token: 't' });
		await store.put('/fr/fr/a', page_entry(), { ttl: 120, tags: ['s:x#f:1'] });
		expect(calls).toEqual([
			[
				'EVAL',
				PUT_SCRIPT,
				'4',
				'og:a:/fr/fr/a',
				'og:g:/fr/fr/a',
				expect.stringMatching(/^og:f:./),
				'og:t:s:x#f:1',
				'/fr/fr/a',
				expect.stringMatching(/^\d+$/),
				expect.any(String)
			]
		]);
		expect(left('og:t:s:x#f:1')).toBe(120);
		calls.length = 0;
		const keys = await store.evictByTag!('s:x#f:1');
		expect(keys).toEqual(['/fr/fr/a']);
		expect(calls).toEqual([['EVAL', TAKE_TAG_SCRIPT, '1', 'og:t:s:x#f:1', 'og:a:', 'og:g:']]);
		expect(await store.get('/fr/fr/a')).toBeNull();
	});

	it('a page that has expired by the server’s clock when the put arrives is not stored, and the put says the app’s clock is behind (#3089)', async () => {
		const store = new UpstashStore({ url: 'https://x.upstash.io', token: 't' });
		const ticket = new_ticket(120);
		const expired = Object.defineProperty(new_ticket(120), 'until', { value: Date.now() - 1 });
		await expect(
			store.put('/fr/fr/a', page_entry(), {
				ttl: 120,
				tags: ['s:x#f:1'],
				[TICKET]: ticket
			} as Ticketed)
		).resolves.toBeUndefined();
		await expect(
			store.put('/fr/fr/b', page_entry(), {
				ttl: 120,
				tags: ['s:x#f:1'],
				[TICKET]: expired
			} as Ticketed)
		).rejects.toMatchObject({ code: 'postrender_put_expired' });
		expect(await store.get('/fr/fr/b')).toBeNull();
	});

	it('only ever extends a tag set’s expiry', async () => {
		const store = new UpstashStore({ url: 'https://x.upstash.io', token: 't' });
		await store.put('/page', page_entry(), { ttl: 86_400, tags: ['t'] });
		await store.put('/short', page_entry(), { ttl: 600, tags: ['t'] });
		expect(left('og:t:t')).toBe(86_400);
	});

	it('escapes glob characters of a prefix in the SCAN pattern', async () => {
		const store = new UpstashStore({ url: 'https://x.upstash.io', token: 't' });
		await store.evictWhere({ prefix: '/a*?/' });
		expect(calls).toContainEqual(['SCAN', '0', 'MATCH', 'og:a:/a\\*\\?/*', 'COUNT', '250']);
	});

	it('a root prefix scans every key', async () => {
		const store = new UpstashStore({ url: 'https://x.upstash.io', token: 't' });
		await store.evictWhere({ prefix: '/' });
		expect(calls).toContainEqual(['SCAN', '0', 'MATCH', 'og:a:/*', 'COUNT', '250']);
	});
});

describe('cloudflare edge adapter', () => {
	const captured: { url: string; init: RequestInit }[] = [];
	beforeEach(() => {
		captured.length = 0;
		vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
			captured.push({ url: String(url), init: init ?? {} });
			return new Response('{"success":true}', { status: 200 });
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('bearer-authed zone purge: files for urls, prefixes for subtrees; cache-tag stamping', async () => {
		const edge = new CloudflareEdge({
			zoneId: 'z1',
			apiToken: 'tok',
			site: 'https://www.example.com'
		});
		expect(edge.headers({ url: '/fr/fr/x', ttl: 60 })['cache-tag']).toBe(
			'p:/,p:/fr,p:/fr/fr,p:/fr/fr/x'
		);
		await edge.purgeUrl('/fr/fr/x');
		expect(captured[0].url).toContain('/client/v4/zones/z1/purge_cache');
		expect((captured[0].init.headers as Record<string, string>).authorization).toBe('Bearer tok');
		expect(JSON.parse(String(captured[0].init.body))).toEqual({
			files: ['https://www.example.com/fr/fr/x']
		});
		await edge.purgeWhere({ prefix: '/fr/fr/' });
		expect(JSON.parse(String(captured[1].init.body))).toEqual({
			prefixes: ['www.example.com/fr/fr']
		});
	});
});

describe('cloudflare KV store', () => {
	function fake_kv(): KvNamespaceLike & { data: Map<string, string> } {
		const data = new Map<string, string>();
		return {
			data,
			async get(key) {
				return data.get(key) ?? null;
			},
			async put(key, value) {
				data.set(key, value);
			},
			async delete(key) {
				data.delete(key);
			},
			async list({ prefix }) {
				return {
					keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
					list_complete: true
				};
			}
		};
	}

	it('clamps a TTL under 60 seconds up to KV’s 60-second floor, for the page and its tag keys (which outlive it by a minute)', async () => {
		const ttls: unknown[] = [];
		const kv = fake_kv();
		const store = new CloudflareKvStore({
			...kv,
			async put(key, value, opts) {
				ttls.push(opts?.expirationTtl);
				return kv.put(key, value, opts);
			}
		});
		await store.put('/a', page_entry(), { ttl: 10, tags: ['t'] });
		expect(ttls).toEqual([120, 60]);
	});

	it('a clear of a source reaches its page until the page expires, though its tag keys were written a second earlier', async () => {
		let now = 0;
		const kept = new Map<string, { value: string; until: number }>();
		const live = (key: string) => {
			const k = kept.get(key);
			return k !== undefined && now < k.until ? k.value : null;
		};
		const store = new CloudflareKvStore({
			async get(key) {
				return live(key);
			},
			async put(key, value, opts) {
				if (key.startsWith('og:a:')) now += 1000;
				kept.set(key, { value, until: now + (opts?.expirationTtl ?? 0) * 1000 });
			},
			async delete(key) {
				kept.delete(key);
			},
			async list({ prefix }) {
				return {
					keys: [...kept.keys()]
						.filter((k) => k.startsWith(prefix) && live(k) !== null)
						.map((name) => ({ name })),
					list_complete: true
				};
			}
		});
		await store.put('/a', page_entry(), { ttl: 120, tags: ['t'] });
		now += 119_500;
		expect(await store.get('/a')).not.toBeNull();
		expect(await store.evictByTag!('t')).toEqual(['/a']);
		expect(await store.get('/a')).toBeNull();
	});

	describe('a put that fails part way', () => {
		beforeEach(() => reset_for_tests());
		afterEach(() => reset_for_tests());

		const open = (key: string): Flight => {
			const f = enter_flight(key);
			if (!('opened' in f)) throw new Error(`a flight is already out for ${key}`);
			return f.opened;
		};

		it('a tag key write that fails, with the store too far down to take the page back out, leaves no page that a clear of its source cannot reach (#3084)', async () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const kv = fake_kv();
			let deletes = 0;
			const store = new CloudflareKvStore({
				...kv,
				async put(key, value, opts) {
					if (key.startsWith('og:t:')) throw new Error('tag write failed');
					return kv.put(key, value, opts);
				},
				async delete() {
					deletes++;
					throw new Error('the store is down');
				}
			});
			const runtime = install({ store });
			const flight = open('/p/');
			await store_render(runtime, '/p/', page_entry(), { ttl: 60, tags: ['s:t'] }, flight);
			flight.settle({ stored: null });
			await vi.waitFor(() => expect(deletes).toBe(3), { timeout: 3000 });
			await invalidate_tags(['s:t'], runtime);
			expect(await store.get('/p/')).toBeNull();
			warn.mockRestore();
		});

		it('a tag key write that fails leaves no page that a clear of its source cannot reach (#3084)', async () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const kv = fake_kv();
			const store = new CloudflareKvStore({
				...kv,
				async put(key, value, opts) {
					if (key.startsWith('og:t:')) throw new Error('tag write failed');
					return kv.put(key, value, opts);
				}
			});
			const runtime = install({ store });
			const flight = open('/p/');
			expect(
				await store_render(runtime, '/p/', page_entry(), { ttl: 60, tags: ['s:t'] }, flight)
			).toBe('not-kept');
			flight.settle({ stored: null });
			await invalidate_tags(['s:t'], runtime);
			expect(await store_get(runtime, '/p/')).toBeNull();
			warn.mockRestore();
		});

		it('a put that fails and lands after its take-back keeps its page on KV, which has no conditional write, until a source it read is cleared (#3089)', async () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const kv = fake_kv();
			const landing = Promise.withResolvers<void>();
			const late: { put?: Promise<void> } = {};
			let deleted = false;
			const store = new CloudflareKvStore({
				...kv,
				async put(key, value, opts) {
					if (late.put || !key.startsWith('og:a:')) return kv.put(key, value, opts);
					late.put = landing.promise.then(() => kv.put(key, value, opts));
					throw new Error('the client timed out; the put is still on its way');
				},
				async delete(key) {
					if (key === 'og:a:/p/') deleted = true;
					return kv.delete(key);
				}
			});
			const runtime = install({ store });
			const flight = open('/p/');
			expect(
				await store_render(runtime, '/p/', page_entry(), { ttl: 60, tags: ['s:t'] }, flight)
			).toBe('not-kept');
			flight.settle({ stored: null });
			await vi.waitFor(() => expect(deleted).toBe(true));
			landing.resolve();
			await late.put;
			expect(await store_get(runtime, '/p/')).not.toBeNull();
			await invalidate_tags(['s:t'], runtime);
			expect(await store_get(runtime, '/p/')).toBeNull();
			warn.mockRestore();
		});

		it('a put that stores the page and then fails, for a render no publish made stale, leaves no page stored (#3084)', async () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const store = new MemoryStore();
			const put = store.put.bind(store);
			store.put = async (key, entry, options) => {
				await put(key, entry, { ...options, tags: [] });
				throw new Error('the tag write failed after the page landed');
			};
			const runtime = install({ store });
			const flight = open('/p/');
			expect(
				await store_render(runtime, '/p/', page_entry(), { ttl: 60, tags: ['s:t'] }, flight)
			).toBe('not-kept');
			flight.settle({ stored: null });
			await vi.waitFor(async () => expect(await store_get(runtime, '/p/')).toBeNull());
			warn.mockRestore();
		});

		it('a failed put’s take-back deletes the page and keeps its tag keys', async () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const kv = fake_kv();
			const store = new CloudflareKvStore({
				...kv,
				async put(key, value, opts) {
					await kv.put(key, value, opts);
					if (key === 'og:t:s:u:/p/') throw new Error('the put failed after its tag keys landed');
				}
			});
			const evict_where = vi.spyOn(store, 'evictWhere');
			const evict_by_tag = vi.spyOn(store, 'evictByTag');
			const runtime = install({ store });
			const flight = open('/p/');
			expect(
				await store_render(runtime, '/p/', page_entry(), { ttl: 60, tags: ['s:t', 's:u'] }, flight)
			).toBe('not-kept');
			flight.settle({ stored: null });
			await vi.waitFor(() => expect(kv.data.has('og:a:/p/')).toBe(false));
			await new Promise((r) => setTimeout(r, 0));
			expect(evict_where).not.toHaveBeenCalled();
			expect(evict_by_tag).not.toHaveBeenCalled();
			expect([...kv.data.keys()].filter((k) => k.startsWith('og:t:'))).toEqual([
				'og:t:s:t:/p/',
				'og:t:s:u:/p/'
			]);
			warn.mockRestore();
		});
	});

	it('a publish of a source still clears a page whose earlier copy read it, as KV keeps tag keys until they expire', async () => {
		const store = new CloudflareKvStore(fake_kv());
		await store.put('/a', page_entry(), { ttl: 60, tags: ['t'] });
		await store.put('/a', page_entry(), { ttl: 60, tags: ['u'] });
		expect(await store.evictByTag!('t')).toEqual(['/a']);
		expect(await store.get('/a')).toBeNull();
	});

	it('round-trips, prefix-evicts, and runs the sentinel-key tag index', async () => {
		const kv = fake_kv();
		const store = new CloudflareKvStore(kv);
		await store.put('/fr/fr/a', page_entry(), { ttl: 60, tags: ['s:x#f:1'] });
		await store.put('/fr/fr/b', page_entry(), { ttl: 60 });
		await store.put('/fright', page_entry(), { ttl: 60 });
		expect((await store.get('/fr/fr/a'))?.kind).toBe('page');

		const keys = await store.evictByTag!('s:x#f:1');
		expect(keys).toEqual(['/fr/fr/a']);
		expect(await store.get('/fr/fr/a')).toBeNull();

		await store.evictWhere({ prefix: '/fr/fr' });
		expect(await store.get('/fr/fr/b')).toBeNull();
		expect(await store.get('/fright')).not.toBeNull();

		await store.evictWhere({ prefix: '/' });
		expect(await store.get('/fright')).toBeNull();
	});
});

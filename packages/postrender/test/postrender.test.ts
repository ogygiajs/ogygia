// postrender — unit legs: keying, the store CONTRACT (lane 1 memory always; lane 2 real Valkey
// when REDIS_URL is set), observed purity, single-flight + fan-out, and the two edge adapters'
// REAL request shapes (signing included) captured through a stubbed fetch.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHash, createHmac } from 'node:crypto';
import { STALE } from '@ogygia/machine';
import { store_key, normalize_prefix, prefix_tags, PREFIX_TAG_DEPTH } from '../src/key.ts';
import { MemoryStore } from '../src/memory-store.ts';
import { ValkeyStore, type ValkeyLike } from '../src/adapters/valkey.ts';
import { UpstashStore } from '../src/adapters/upstash.ts';
import { PUT_SCRIPT } from '../src/adapters/tag-index.ts';
import { eval_args, run_script, type Call } from './lua-fake.ts';
import { resp_client } from './resp-client.ts';
import { RETRACT, TICKET, new_ticket, type Retracts, type Ticket } from '../src/ticket.ts';
import { AkamaiEdge } from '../src/adapters/akamai.ts';
import { CloudFrontEdge } from '../src/adapters/cloudfront.ts';
import {
	install,
	current_runtime,
	reset_for_tests,
	store_get,
	store_put,
	store_render,
	enter_flight,
	type Flight,
	invalidate,
	invalidateWhere,
	invalidate_tags,
	self_evict
} from '../src/registry.ts';
import server from '../src/server.ts';
import { observe_event } from '../src/observe.ts';
import { defineServer } from '@ogygia/core/plugin';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { find_stitch_holes, stitch_html } from '../src/stitch.ts';
import type {
	PostrenderEntry,
	PostrenderPutOptions,
	PostrenderStore,
	EdgeAdapter
} from '../src/types.ts';

const page_entry = (html = '<html>x</html>'): PostrenderEntry => ({
	kind: 'page',
	html,
	headers: { 'content-type': 'text/html' },
	created: Date.now()
});

/** A render's ticket whose page had already expired when it was made (the app's clock behind). */
const expired_ticket = (ttl: number): Ticket =>
	Object.defineProperty(new_ticket(ttl), 'until', { value: Date.now() - 1 });

/** Put options carrying a render's ticket, as the registry sends them. */
const ticketed = (ttl: number, tags: string[], ticket: Ticket) => ({ ttl, tags, [TICKET]: ticket });

// ── keying ─────────────────────────────────────────────────────────────────────────────────────

describe('postrender/key', () => {
	it('key is the pathname, verbatim (trailing slash preserved)', () => {
		expect(store_key('/fr/fr/')).toBe('/fr/fr/');
		expect(store_key('/fr/fr')).toBe('/fr/fr');
	});

	it('key keeps an encoded slash encoded, in one spelling: /x/a%2Fb is never /x/a/b', () => {
		expect(store_key('/x/a%2Fb')).toBe('/x/a%2Fb');
		expect(store_key('/x/a%2fb')).toBe('/x/a%2Fb');
		expect(store_key('/x/a%2Fb')).not.toBe(store_key('/x/a/b'));
		expect(store_key('/%7Ex')).toBe('/~x');
	});

	it('key of a path given decoded is the key of the same path as a URL carries it', () => {
		expect(store_key('/fr/é')).toBe(new URL('http://k/fr/é').pathname);
		expect(store_key('/a b')).toBe('/a%20b');
		expect(store_key('/100%')).toBe('/100%25');
		expect(store_key('/a?b#c')).toBe('/a%3Fb%23c');
	});

	it('normalize_prefix enforces the leading slash and strips trailing ones (root survives)', () => {
		expect(normalize_prefix('fr/fr')).toBe('/fr/fr');
		expect(normalize_prefix('/fr/fr/')).toBe('/fr/fr');
		expect(normalize_prefix('/')).toBe('/');
	});

	it('prefix_tags is depth-capped, under the root every page carries', () => {
		expect(prefix_tags('/fr/fr/solar/panels/x')).toEqual(['/', '/fr', '/fr/fr', '/fr/fr/solar']);
		expect(prefix_tags('/docs')).toEqual(['/', '/docs']);
		expect(prefix_tags('/')).toEqual(['/']);
		expect(prefix_tags('/a/b/c/d').length).toBe(PREFIX_TAG_DEPTH + 1);
	});
});

// ── the store CONTRACT (one spec, every implementation) ────────────────────────────────────────

function store_contract(name: string, make: () => Promise<PostrenderStore> | PostrenderStore) {
	describe(`store contract: ${name}`, () => {
		let store: PostrenderStore;
		beforeEach(async () => {
			store = await make();
		});

		it('round-trips a page entry', async () => {
			await store.put('/a/', page_entry('<html>A</html>'), { ttl: 60 });
			const got = await store.get('/a/');
			expect(got?.kind).toBe('page');
			expect(got && got.kind === 'page' ? got.html : '').toBe('<html>A</html>');
		});

		it('round-trips a redirect entry', async () => {
			await store.put(
				'/old/',
				{ kind: 'redirect', status: 301, location: '/new/', created: Date.now() },
				{ ttl: 60 }
			);
			const got = await store.get('/old/');
			expect(got?.kind).toBe('redirect');
			expect(got && got.kind === 'redirect' ? got.location : '').toBe('/new/');
		});

		it('misses on unknown keys', async () => {
			expect(await store.get('/nope/')).toBeNull();
		});

		it('evict removes exactly one key', async () => {
			await store.put('/a/', page_entry(), { ttl: 60 });
			await store.put('/b/', page_entry(), { ttl: 60 });
			await store.evict('/a/');
			expect(await store.get('/a/')).toBeNull();
			expect(await store.get('/b/')).not.toBeNull();
		});

		it('TTL backstop: an expired entry is a miss', async () => {
			await store.put('/short/', page_entry(), { ttl: 1 });
			expect(await store.get('/short/')).not.toBeNull();
			await new Promise((r) => setTimeout(r, 1100));
			expect(await store.get('/short/')).toBeNull();
		});

		it('evictWhere removes the subtree and never a lookalike sibling', async () => {
			await store.put('/fr/fr', page_entry(), { ttl: 60 });
			await store.put('/fr/fr/solar/', page_entry(), { ttl: 60 });
			await store.put('/fr/fright/', page_entry(), { ttl: 60 });
			await store.evictWhere({ prefix: '/fr/fr/' });
			expect(await store.get('/fr/fr')).toBeNull();
			expect(await store.get('/fr/fr/solar/')).toBeNull();
			expect(await store.get('/fr/fright/')).not.toBeNull();
		});

		it('a publish of a source clears no page whose stored render stopped reading it', async () => {
			await store.put('/a/', page_entry(), { ttl: 60, tags: ['t'] });
			await store.evict('/a/');
			await store.put('/a/', page_entry(), { ttl: 60, tags: ['u'] });
			await store.put('/b/', page_entry(), { ttl: 60, tags: ['t'] });
			await store.put('/b/', page_entry(), { ttl: 60, tags: ['u'] });
			await store.put('/c/', page_entry(), { ttl: 60, tags: ['t'] });
			await store.put('/c/', page_entry(), { ttl: 60 });
			expect(await store.evictByTag!('t')).toEqual([]);
			expect(await store.get('/a/')).not.toBeNull();
			expect(await store.get('/b/')).not.toBeNull();
			expect(await store.get('/c/')).not.toBeNull();
			expect((await store.evictByTag!('u')).sort()).toEqual(['/a/', '/b/']);
		});

		it('a page stored again after it expired is cleared by no source only its expired copy read', async () => {
			await store.put('/a/', page_entry(), { ttl: 1, tags: ['t'] });
			await store.put('/b/', page_entry(), { ttl: 60, tags: ['t'] });
			await new Promise((r) => setTimeout(r, 1100));
			await store.put('/a/', page_entry(), { ttl: 60, tags: ['u'] });
			await store.put('/c/', page_entry(), { ttl: 1, tags: ['t'] });
			await store.put('/d/', page_entry(), { ttl: 60, tags: ['t'] });
			await new Promise((r) => setTimeout(r, 1100));
			await store.put('/c/', page_entry(), { ttl: 60 });
			expect((await store.evictByTag!('t')).sort()).toEqual(['/b/', '/d/']);
			expect(await store.get('/a/')).not.toBeNull();
			expect(await store.get('/c/')).not.toBeNull();
		});

		it('evictWhere at the root clears every key (the deploy thaw)', async () => {
			await store.put('/', page_entry(), { ttl: 60 });
			await store.put('/a/', page_entry(), { ttl: 60 });
			await store.put('/fr/fr/solar/', page_entry(), { ttl: 60 });
			await store.evictWhere({ prefix: '/' });
			expect(await store.get('/')).toBeNull();
			expect(await store.get('/a/')).toBeNull();
			expect(await store.get('/fr/fr/solar/')).toBeNull();
		});
	});
}

store_contract('memory (tier 1)', () => new MemoryStore());

// A faithful little Valkey fake (get/set EX/del/scan MATCH+COUNT with cursor) so the adapter's
// command usage is exercised on every PR; the REAL server runs the same contract below.
// (RegExp.escape is not in Node 22, which CI runs)
const REGEX_SPECIAL_G = /[\\^$.*+?()[\]{}|/-]/g;
const regex_escape = (s: string): string => s.replace(REGEX_SPECIAL_G, '\\$&');

function fake_valkey(
	/** how far the server's clock is ahead of the app's, in ms */
	ahead = 0
): ValkeyLike & { data: Map<string, string>; expiry: Map<string, number> } {
	const data = new Map<string, string>();
	const sets = new Map<string, Set<string>>();
	const expiry = new Map<string, number>();
	let frozen: number | null = null;
	const now = () => frozen ?? Date.now() + ahead;
	const alive = (key: string) => {
		const at = expiry.get(key);
		if (at !== undefined && now() >= at) {
			data.delete(key);
			expiry.delete(key);
		}
		return data.has(key);
	};
	const alive_set = (key: string) => {
		const at = expiry.get(key);
		if (at !== undefined && now() >= at) {
			sets.delete(key);
			expiry.delete(key);
		}
		return sets.has(key);
	};
	const call: Call = (cmd, key, ...a) => {
		if (cmd === 'SADD') {
			let set = sets.get(key);
			if (!set) sets.set(key, (set = new Set()));
			set.add(a[0]);
		} else if (cmd === 'SISMEMBER') return alive_set(key) && sets.get(key)!.has(a[0]) ? 1 : 0;
		else if (cmd === 'PTTL') {
			if (!alive_set(key) && !alive(key)) return -2;
			const at = expiry.get(key);
			return at === undefined ? -1 : at - now();
		} else if (cmd === 'PEXPIREAT') {
			if (!alive_set(key) && !alive(key)) return 0;
			expiry.set(key, Number(a[0]));
		} else if (cmd === 'EXISTS') return alive_set(key) || alive(key) ? 1 : 0;
		else if (cmd === 'SET') {
			data.set(key, a[0]);
			expiry.delete(key);
		} else if (cmd === 'DEL') {
			data.delete(key);
			sets.delete(key);
			expiry.delete(key);
		} else if (cmd === 'SMEMBERS') return alive_set(key) ? [...sets.get(key)!] : [];
		else if (cmd === 'TTL') {
			if (!alive_set(key) && !alive(key)) return -2;
			const at = expiry.get(key);
			return at === undefined ? -1 : Math.ceil((at - now()) / 1000);
		} else throw new Error(`ERR unknown command '${cmd}'`);
		return 1;
	};
	return {
		data,
		expiry,
		async get(key) {
			return alive(key) ? (data.get(key) ?? null) : null;
		},
		async set(key, value, ...args) {
			if (args.some((a) => typeof a === 'object' && a !== null))
				throw new Error('ERR syntax error');
			data.set(key, value);
			const ttl = args[0] === 'EX' ? Number(args[1]) : null;
			if (ttl !== null) expiry.set(key, Date.now() + ttl * 1000);
			else expiry.delete(key);
		},
		async del(...keys) {
			for (const k of keys) {
				data.delete(k);
				sets.delete(k);
				expiry.delete(k);
			}
		},
		async sadd(key, ...members) {
			let set = sets.get(key);
			if (!set) sets.set(key, (set = new Set()));
			for (const m of members) set.add(m);
		},
		async smembers(key) {
			return alive_set(key) ? [...sets.get(key)!] : [];
		},
		async eval(script, ...rest) {
			const { keys, args } = eval_args(rest);
			frozen = Date.now() + ahead;
			try {
				return run_script(call, script, keys, args);
			} finally {
				frozen = null;
			}
		},
		async scan(cursor, ...args) {
			// single-page cursor; honor MATCH with the same glob subset the adapter emits
			const match = String(args[args.indexOf('MATCH') + 1]);
			const source: string[] = [];
			for (let i = 0; i < match.length; i++) {
				const c = match[i];
				if (c === '\\') source.push(regex_escape(match[++i]));
				else if (c === '*') source.push('.*');
				else if (c === '?') source.push('.');
				else source.push(regex_escape(c));
			}
			const re = new RegExp(`^${source.join('')}$`);
			return ['0', [...data.keys(), ...sets.keys()].filter((k) => re.test(k))] as unknown;
		}
	};
}

/**
 * node-redis v4 (`@redis/client` 1.x) over the same server: each command takes ONE options object,
 * and a positional extra is dropped without a word. `set(k, v, 'EX', ttl)` stores with no expiry,
 * `scan(c, 'MATCH', p)` walks every key, `del(a, b)` deletes `a` alone. Its set commands are
 * camelCase only.
 */
function fake_node_redis(server = fake_valkey()) {
	const bag = (o: unknown): Record<string, unknown> =>
		typeof o === 'object' && o !== null ? (o as Record<string, unknown>) : {};
	return {
		data: server.data,
		expiry: server.expiry,
		get: (key: string) => server.get(key),
		async set(key: string, value: string, options?: unknown) {
			const ex = bag(options).EX;
			return ex === undefined ? server.set(key, value) : server.set(key, value, 'EX', ex);
		},
		async del(keys: string | string[]) {
			return server.del(...(Array.isArray(keys) ? keys : [keys]));
		},
		async scan(cursor: string | number, options?: unknown) {
			const match = bag(options).MATCH;
			const [next, keys] = (await server.scan(cursor, 'MATCH', match ?? '*')) as [string, string[]];
			return { cursor: Number(next), keys };
		},
		async sAdd(key: string, members: string | string[]) {
			return server.sadd!(key, ...(Array.isArray(members) ? members : [members]));
		},
		sMembers: (key: string) => server.smembers!(key),
		async eval(script: string, options?: unknown) {
			const { keys = [], arguments: args = [] } = bag(options) as {
				keys?: string[];
				arguments?: string[];
			};
			return server.eval!(script, keys.length, ...keys, ...args);
		}
	};
}

/**
 * node-redis v5 (`redis` 5.x, what `npm i redis` installs): the v4 shapes, but its encoder takes
 * strings and buffers only, so a number cursor throws, and the reply's cursor is a string.
 */
function fake_node_redis_v5(server = fake_valkey()) {
	const v4 = fake_node_redis(server);
	return {
		...v4,
		async scan(cursor: unknown, options?: unknown) {
			if (typeof cursor !== 'string')
				throw new TypeError(`Invalid argument type: ${typeof cursor}`);
			const { cursor: next, keys } = await v4.scan(cursor, options);
			return { cursor: String(next), keys };
		}
	};
}

store_contract('valkey (ioredis fake)', () => new ValkeyStore(fake_valkey()));
store_contract('valkey (node-redis v4 fake)', () => new ValkeyStore(fake_node_redis()));
store_contract('valkey (node-redis v5 fake)', () => new ValkeyStore(fake_node_redis_v5()));

describe('valkey over node-redis v5', () => {
	it('a prefix eviction sends the scan cursor as a string, which v5 requires', async () => {
		const client = fake_node_redis_v5();
		await client.set('sess:alice', 'signed in');
		const store = new ValkeyStore(client);
		await store.put('/fr/a/', page_entry(), { ttl: 60 });
		await store.evictWhere({ prefix: '/fr/' });
		expect(await store.get('/fr/a/')).toBeNull();
		expect(await client.get('sess:alice')).toBe('signed in');
	});
});

describe('valkey over node-redis v4', () => {
	it('stores with the TTL as the key’s expiry', async () => {
		const client = fake_node_redis();
		await new ValkeyStore(client).put('/x/', page_entry(), { ttl: 60 });
		expect(client.expiry.has('og:a:/x/')).toBe(true);
	});

	it('a prefix eviction never deletes a key that is not ogygia’s', async () => {
		const client = fake_node_redis();
		await client.set('sess:alice', 'signed in');
		const store = new ValkeyStore(client);
		await store.put('/fr/a/', page_entry(), { ttl: 60 });
		await store.evictWhere({ prefix: '/fr/' });
		expect(await store.get('/fr/a/')).toBeNull();
		expect(await client.get('sess:alice')).toBe('signed in');
	});

	it('evicting a tag drops every page that carries it, not the first alone', async () => {
		const store = new ValkeyStore(fake_node_redis());
		await store.put('/a/', page_entry(), { ttl: 60, tags: ['t'] });
		await store.put('/b/', page_entry(), { ttl: 60, tags: ['t'] });
		expect((await store.evictByTag!('t')).sort()).toEqual(['/a/', '/b/']);
		expect(await store.get('/a/')).toBeNull();
		expect(await store.get('/b/')).toBeNull();
	});
});

describe('valkey tag index lifetime', () => {
	it('a put that lands after its fence expired stores nothing (#3089)', async () => {
		const store = new ValkeyStore(fake_valkey());
		const expired = expired_ticket(10);
		await expect(
			store.put('/old/', page_entry(), ticketed(10, ['t'], expired))
		).rejects.toMatchObject({ code: 'postrender_put_expired' });
		expect(await store.get('/old/')).toBeNull();
		expect(await store.evictByTag!('t')).toEqual([]);
	});

	it('a put that arrives expired leaves the page stored before it, and that page’s sources, as they were (#3089)', async () => {
		const store = new ValkeyStore(fake_valkey());
		await store.put('/b/', page_entry(), { ttl: 60, tags: ['t'] });
		await store.put('/b/', page_entry(), { ttl: 60, tags: ['u'] });
		const expired = expired_ticket(60);
		await expect(
			store.put('/b/', page_entry(), ticketed(60, ['v'], expired))
		).rejects.toMatchObject({ code: 'postrender_put_expired' });
		expect(await store.evictByTag!('t')).toEqual([]);
		expect(await store.get('/b/')).not.toBeNull();
	});

	it('a put whose take-back landed first stores nothing, and another put of the page still does (#3089)', async () => {
		const store = new ValkeyStore(fake_valkey());
		const ticket = new_ticket(10);
		await (store as unknown as Retracts)[RETRACT]('/p/', ticket);
		await store.put('/p/', page_entry(), ticketed(10, ['t'], ticket));
		expect(await store.get('/p/')).toBeNull();
		await store.put('/p/', page_entry(), { ttl: 10, tags: ['t'] });
		expect(await store.get('/p/')).not.toBeNull();
	});

	it('a short-lived entry never shortens the tag set of a long-lived one', async () => {
		const client = fake_valkey();
		const store = new ValkeyStore(client);
		await store.put('/page/', page_entry(), { ttl: 86_400, tags: ['s:cms#nav:x'] });
		await store.put('/short/', page_entry(), { ttl: 600, tags: ['s:cms#nav:x'] });
		const left = (client.expiry.get('og:t:s:cms#nav:x')! - Date.now()) / 1000;
		expect(left).toBeGreaterThan(86_000);
		expect((await store.evictByTag!('s:cms#nav:x')).sort()).toEqual(['/page/', '/short/']);
		expect(await store.get('/page/')).toBeNull();
	});

	it('a longer-lived entry extends the tag set', async () => {
		const client = fake_valkey();
		const store = new ValkeyStore(client);
		await store.put('/short/', page_entry(), { ttl: 600, tags: ['t'] });
		await store.put('/page/', page_entry(), { ttl: 86_400, tags: ['t'] });
		const left = (client.expiry.get('og:t:t')! - Date.now()) / 1000;
		expect(left).toBeGreaterThan(86_000);
	});
});

describe('valkey pages stored by an older build', () => {
	it("a page an older build stored over a newer one's is cleared by the source it read", async () => {
		const client = fake_valkey();
		const store = new ValkeyStore(client);
		await store.put('/a/', page_entry(), { ttl: 60, tags: ['u'] });
		await new Promise((r) => setTimeout(r, 5));
		await client.set('og:a:/a/', JSON.stringify(page_entry()), 'EX', 60);
		await client.sadd!('og:t:t', '/a/');
		expect(await store.evictByTag!('t')).toEqual(['/a/']);
		expect(await store.get('/a/')).toBeNull();
	});
});

describe('valkey client families and glob paths', () => {
	it('evicts a prefix that holds a glob character literally, never a sibling it would match as a glob', async () => {
		const store = new ValkeyStore(fake_valkey());
		await store.put('/a*/x/', page_entry(), { ttl: 60 });
		await store.put('/ab/x/', page_entry(), { ttl: 60 });
		await store.evictWhere({ prefix: '/a*/' });
		expect(await store.get('/a*/x/')).toBeNull();
		expect(await store.get('/ab/x/')).not.toBeNull();
	});

	it('speaks ioredis: EVAL with its key count and keys in order, never an options bag', async () => {
		const base = fake_valkey();
		const evals: unknown[][] = [];
		const store = new ValkeyStore({
			...base,
			async eval(script, ...args) {
				evals.push(args);
				return base.eval!(script, ...args);
			}
		});
		await store.put('/x/', page_entry(), { ttl: 60, tags: ['t'] });
		expect(evals).toEqual([
			[
				4,
				'og:a:/x/',
				'og:g:/x/',
				expect.stringMatching(/^og:f:./),
				'og:t:t',
				'/x/',
				expect.stringMatching(/^\d+$/),
				expect.any(String)
			]
		]);
		expect(await store.get('/x/')).not.toBeNull();
	});
});

const REDIS_URL = process.env.REDIS_URL;
describe.skipIf(!REDIS_URL)('store contract: valkey (REAL server via REDIS_URL)', () => {
	// Lane 2: identical spec against a live server, through a client of the test's own (no
	// client package), so the store scripts' own text runs.
	it('runs the shared contract', async () => {
		const client = await resp_client(REDIS_URL!);
		try {
			await client.set('contract-foreign', 'kept');
			const store = new ValkeyStore(client);
			await store.put('/contract/x/', page_entry(), { ttl: 30, tags: ['contract-t'] });
			await store.put('/contract/y/', page_entry(), { ttl: 10, tags: ['contract-t'] });
			expect((await store.get('/contract/x/'))?.kind).toBe('page');
			expect(await client.command('TTL', 'og:a:/contract/x/')).toBeGreaterThan(0);
			expect(await client.command('TTL', 'og:t:contract-t')).toBeGreaterThan(20);
			await store.evictWhere({ prefix: '/contract/x' });
			expect(await store.get('/contract/x/')).toBeNull();
			expect(await client.get('contract-foreign')).toBe('kept');
			expect(await store.evictByTag!('contract-t')).toContain('/contract/y/');
			expect(await store.get('/contract/y/')).toBeNull();
			await store.put('/contract/z/', page_entry(), { ttl: 30, tags: ['contract-old'] });
			await store.evict('/contract/z/');
			await store.put('/contract/z/', page_entry(), { ttl: 30, tags: ['contract-new'] });
			expect(await store.evictByTag!('contract-old')).toEqual([]);
			expect(await store.get('/contract/z/')).not.toBeNull();
			expect(await store.evictByTag!('contract-new')).toEqual(['/contract/z/']);
		} finally {
			await client.del('contract-foreign', 'og:a:/contract/z/');
			await client.quit();
		}
	});

	it('a put that lands after its take-back stores nothing, on a real server (#3089)', async () => {
		const client = await resp_client(REDIS_URL!);
		try {
			const store = new ValkeyStore(client);
			const ticket = new_ticket(30);
			await (store as unknown as Retracts)[RETRACT]('/contract/late/', ticket);
			await store.put('/contract/late/', page_entry(), ticketed(30, ['contract-l'], ticket));
			expect(await store.get('/contract/late/')).toBeNull();
			expect(await store.evictByTag!('contract-l')).toEqual([]);
			await store.put('/contract/late/', page_entry(), { ttl: 30, tags: ['contract-l'] });
			expect(await store.get('/contract/late/')).not.toBeNull();
			expect(await store.evictByTag!('contract-l')).toEqual(['/contract/late/']);
		} finally {
			await client.quit();
		}
	});

	it('a put that lands after its fence expired stores nothing, on a real server (#3089)', async () => {
		const client = await resp_client(REDIS_URL!);
		try {
			const store = new ValkeyStore(client);
			await store.put('/contract/old/', page_entry(), { ttl: 30, tags: ['contract-p'] });
			await store.put('/contract/old/', page_entry(), { ttl: 30, tags: ['contract-q'] });
			const expired = expired_ticket(30);
			await expect(
				store.put('/contract/old/', page_entry(), ticketed(30, ['contract-o'], expired))
			).rejects.toMatchObject({ code: 'postrender_put_expired' });
			expect(await client.command('EXISTS', 'og:t:contract-o')).toBe(0);
			expect(await client.command('EXISTS', `og:f:${expired.id}`)).toBe(0);
			expect(await store.evictByTag!('contract-p')).toEqual([]);
			expect(await store.evictByTag!('contract-q')).toEqual(['/contract/old/']);
		} finally {
			await client.quit();
		}
	});
});

// ── registry: single-flight + invalidation fan-out ─────────────────────────────────────────────

describe('postrender/registry', () => {
	beforeEach(() => reset_for_tests());
	afterEach(() => reset_for_tests());

	/** Opens the flight for `key` (none may be out). */
	const open = (key: string): Flight => {
		const f = enter_flight(key);
		if (!('opened' in f)) throw new Error(`a flight is already out for ${key}`);
		return f.opened;
	};
	/** Joins the flight out for `key` (one must be). */
	const join = (key: string) => {
		const f = enter_flight(key);
		if (!('joined' in f)) throw new Error(`no flight is out for ${key}`);
		return f.joined;
	};
	const tick = () => new Promise((r) => setTimeout(r, 0));

	it('single-flight: joiners see the first render’s outcome', async () => {
		const flight = open('/hot/');
		const joined = join('/hot/');
		const entry = page_entry();
		flight.settle({ stored: entry });
		expect(await joined).toEqual({ stored: entry });
		// the flight is gone once settled: the next request opens one
		expect('opened' in enter_flight('/hot/')).toBe(true);
	});

	it('single-flight: a flight settles once, and a late settle never ends a newer flight (#194)', async () => {
		const first = open('/hot/');
		const joined_first = join('/hot/');
		first.settle({ stored: null }); // the request that opened it ended (its `done`)
		expect(await joined_first).toEqual({ stored: null });
		const second = open('/hot/');
		const joined_second = join('/hot/');
		first.settle({ stored: page_entry() }); // a late, second settle of the old flight
		await tick();
		expect(second.stale).toBe(false); // the newer flight is still open …
		const third = join('/hot/'); // … and still the one joiners find
		const entry = page_entry();
		second.settle({ stored: entry });
		expect(await joined_second).toEqual({ stored: entry });
		expect(await third).toEqual({ stored: entry });
	});

	it('single-flight: an invalidation ends the flights of the pages it evicts, and only those (#194)', async () => {
		// a flight is stale when the invalidation would have evicted its page, had it been stored
		const a = open('/a/');
		const fr = open('/fr/fr/x');
		const fright = open('/fr/fright');
		const b = open('/b/');
		const done = open('/done/');
		done.settle({ stored: null });
		const stale = () => [a, fr, fright, b].map((f) => f.stale);

		await invalidate('/somewhere-else/'); // evicts one other page: no flight here renders it
		expect(stale()).toEqual([false, false, false, false]);

		await invalidate('/a/');
		expect(stale()).toEqual([true, false, false, false]);

		await invalidateWhere({ prefix: '/fr/fr/' }); // the subtree, never `/fr/fright`
		expect(stale()).toEqual([true, true, false, false]);

		await self_evict(current_runtime(), '/b/'); // a form post on /b/ evicts /b/
		expect(stale()).toEqual([true, true, false, true]);

		// a tag names pages by what they read, and a render's receipts are not all in until it ends:
		// every flight still rendering may carry it
		await invalidate_tags(['r:promo']);
		expect(stale()).toEqual([true, true, true, true]);
		expect(done.stale).toBe(false); // a settled one stays as it was
		for (const f of [a, fr, fright, b]) f.settle({ stored: null });
		expect(a.stale).toBe(false);
	});

	it('single-flight: the requests waiting on a render an invalidation ended are let go at once, and the next one opens a new flight', async () => {
		const first = open('/hot/');
		const waiting = [join('/hot/'), join('/hot/')];
		await invalidate('/hot/'); // a publish while it renders
		expect(await Promise.all(waiting)).toEqual([STALE, STALE]); // (the render is still out)
		expect(first.stale).toBe(true);
		const again = open('/hot/'); // a request let go asks again: it renders the page anew
		const joined = join('/hot/'); // and the other joins it
		const entry = page_entry();
		again.settle({ stored: entry });
		first.settle({ stored: null }); // (the old render ends after: it touches nothing)
		expect(await joined).toEqual({ stored: entry });
	});

	it('a render stores nothing while an evict by a tag its page carries is out, and stores beside one by another tag', async () => {
		const puts: string[] = [];
		const evicting = Promise.withResolvers<string[]>();
		const store = new MemoryStore();
		store.evictByTag = () => evicting.promise;
		const put = store.put.bind(store);
		store.put = (key, entry, options) => {
			puts.push(key);
			return put(key, entry, options);
		};
		const runtime = install({ store });
		const cleared = invalidate_tags(['s:promo'], runtime);
		const write = async (key: string, tag: string) => {
			const flight = open(key);
			const kept = await store_render(runtime, key, page_entry(), { ttl: 10, tags: [tag] }, flight);
			flight.settle({ stored: null });
			return kept === 'kept';
		};
		expect([await write('/promo/', 's:promo'), await write('/other/', 's:other')]).toEqual([
			false,
			true
		]);
		evicting.resolve([]);
		await cleared;
		expect(await write('/promo/', 's:promo')).toBe(true);
		expect(puts).toEqual(['/other/', '/promo/']);
	});

	/** A store whose puts fail, and whose evicts wait for `release` (the store is down). */
	const failing_put_store = () => {
		const store = new MemoryStore();
		const release = Promise.withResolvers<void>();
		const evicts: string[] = [];
		const evict = store.evict.bind(store);
		store.put = async () => {
			throw new Error('the put failed');
		};
		store.evict = async (key) => {
			evicts.push(key);
			await release.promise;
			await evict(key);
		};
		return { store, release, evicts };
	};

	it('a failed put of a render no publish made stale answers without waiting for its page to be taken back out (#3084)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { store, release } = failing_put_store();
		const runtime = install({ store });
		const flight = open('/p/');
		const answered = await Promise.race([
			store_render(runtime, '/p/', page_entry(), { ttl: 10, tags: ['s:t'] }, flight),
			new Promise((r) => setTimeout(() => r('waited for the take-back'), 100))
		]);
		release.resolve();
		flight.settle({ stored: null });
		expect(answered).toBe('not-kept');
		warn.mockRestore();
	});

	it('a render of the same page for another host stores nothing while a failed put’s page is being taken back out (#3084)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { store, release, evicts } = failing_put_store();
		const runtime = install({ store });
		const first = enter_flight('/p/', 'a.example.com');
		if (!('opened' in first)) throw new Error('a flight is already out for /p/');
		const failed = store_render(
			runtime,
			'/p/',
			page_entry(),
			{ ttl: 10, tags: ['s:t'] },
			first.opened
		);
		await vi.waitFor(() => expect(evicts).toEqual(['/p/']));
		const second = enter_flight('/p/', 'b.example.com');
		if (!('opened' in second)) throw new Error('a flight is already out for /p/ on b');
		const kept = await store_render(runtime, '/p/', page_entry(), { ttl: 10 }, second.opened);
		release.resolve();
		await failed;
		first.opened.settle({ stored: null });
		second.opened.settle({ stored: null });
		expect(kept).toBe('evict-out');
		warn.mockRestore();
	});

	it('a page another host stored while a failed put was out is taken out with it, a lost cache entry and never a stale one (#3084)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const put = store.put.bind(store);
		const failing = Promise.withResolvers<void>();
		store.put = async (key, entry, options) => {
			if (entry.kind === 'page' && entry.html === '<html>a</html>') {
				await failing.promise;
				throw new Error('the put failed');
			}
			await put(key, entry, options);
		};
		const runtime = install({ store });
		const first = enter_flight('/p/', 'a.example.com');
		const second = enter_flight('/p/', 'b.example.com');
		if (!('opened' in first) || !('opened' in second)) throw new Error('a flight is already out');
		const failed = store_render(
			runtime,
			'/p/',
			page_entry('<html>a</html>'),
			{ ttl: 10 },
			first.opened
		);
		expect(
			await store_render(runtime, '/p/', page_entry('<html>b</html>'), { ttl: 10 }, second.opened)
		).toBe('kept');
		failing.resolve();
		expect(await failed).toBe('not-kept');
		first.opened.settle({ stored: null });
		second.opened.settle({ stored: null });
		await vi.waitFor(async () => expect(await store_get(runtime, '/p/')).toBeNull());
		warn.mockRestore();
	});

	it('a put that lands and then loses its reply, for a render a publish made stale, leaves no page stored (#3083)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const store = new MemoryStore();
		const landing = Promise.withResolvers<void>();
		const put = store.put.bind(store);
		store.put = async (key, entry, options) => {
			await landing.promise;
			await put(key, entry, options);
			throw new Error('connection dropped before the reply');
		};
		const runtime = install({ store });
		const flight = open('/p/');
		const write = store_render(runtime, '/p/', page_entry(), { ttl: 10, tags: ['s:t'] }, flight);
		await invalidate_tags(['s:t'], runtime);
		landing.resolve();
		expect(await write).toBe('not-kept');
		flight.settle({ stored: null });
		expect(await store_get(runtime, '/p/')).toBeNull();
		warn.mockRestore();
	});

	it('a put that fails and then lands after its take-back, for a render a publish made stale, leaves no page stored on Valkey (#3089)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const server = fake_valkey();
		const landing = Promise.withResolvers<void>();
		const late: { put?: Promise<unknown> } = {};
		const store = new ValkeyStore({
			...server,
			async eval(script, ...rest) {
				if (late.put) return server.eval!(script, ...rest);
				late.put = landing.promise.then(() => server.eval!(script, ...rest));
				throw new Error('the client timed out; the put is still on its way to the server');
			}
		});
		const runtime = install({ store });
		const flight = open('/p/');
		const write = store_render(runtime, '/p/', page_entry(), { ttl: 10, tags: ['s:t'] }, flight);
		await invalidate_tags(['s:t'], runtime);
		expect(await write).toBe('not-kept');
		flight.settle({ stored: null });
		landing.resolve();
		await late.put;
		expect(await store_get(runtime, '/p/')).toBeNull();
		warn.mockRestore();
	});

	/** A Valkey or Upstash store over one fake server whose first put fails on the client and lands
	 *  on the server only once `land()` is called; every other call runs at once. */
	/** A Valkey store that keeps its pages under `tenant:<path>`, as an app's subclass might. */
	class TenantStore extends ValkeyStore {
		override put(key: string, entry: PostrenderEntry, options: PostrenderPutOptions) {
			return super.put(`tenant:${key}`, entry, options);
		}
		override get(key: string) {
			return super.get(`tenant:${key}`);
		}
		override evict(key: string) {
			return super.evict(`tenant:${key}`);
		}
	}

	const late_put_store = (kind: 'valkey' | 'upstash' | 'subclass') => {
		const server = fake_valkey();
		const landing = Promise.withResolvers<void>();
		const late: { put?: Promise<unknown> } = {};
		const run_eval = (script: string, ...rest: unknown[]): Promise<unknown> => {
			if (late.put || script !== PUT_SCRIPT) return server.eval!(script, ...rest);
			late.put = landing.promise.then(() => server.eval!(script, ...rest));
			return Promise.reject(new Error('the client timed out; the put is still on its way'));
		};
		const land = async () => {
			landing.resolve();
			await late.put;
		};
		const fenced = () => [...server.data.keys()].some((key) => key.startsWith('og:f:'));
		if (kind === 'valkey')
			return { store: new ValkeyStore({ ...server, eval: run_eval }), land, fenced };
		if (kind === 'subclass')
			return { store: new TenantStore({ ...server, eval: run_eval }), land, fenced };
		vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
			const [cmd, ...a] = JSON.parse(String(init?.body)) as string[];
			try {
				let result: unknown = 'OK';
				if (cmd === 'GET') result = await server.get(a[0]);
				else if (cmd === 'DEL') await server.del(...a);
				else if (cmd === 'SCAN') result = await server.scan(a[0], ...a.slice(1));
				else if (cmd === 'EVAL') result = await run_eval(a[0], ...a.slice(1));
				else throw new Error(`ERR unknown command '${cmd}'`);
				return Response.json({ result });
			} catch (error) {
				return Response.json({ error: (error as Error).message }, { status: 500 });
			}
		});
		return { store: new UpstashStore({ url: 'https://kv.example.com', token: 't' }), land, fenced };
	};

	const CLEARS: [string, (runtime: ReturnType<typeof install>) => Promise<unknown>][] = [
		['a clear of a source it read', (runtime) => invalidate_tags(['s:t'], runtime)],
		['a clear of its URL', () => invalidate('/p/')],
		['a clear of a prefix above it', () => invalidateWhere({ prefix: '/p' })]
	];

	describe.each(['valkey', 'upstash', 'subclass'] as const)('on %s', (kind) => {
		afterEach(() => vi.unstubAllGlobals());

		it.each(CLEARS)(
			'a put that fails and lands after its take-back stores nothing, after %s made the render stale (#3089)',
			async (_clear, clear) => {
				const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
				const { store, land } = late_put_store(kind);
				const runtime = install({ store });
				const flight = open('/p/');
				const write = store_render(
					runtime,
					'/p/',
					page_entry(),
					{ ttl: 10, tags: ['s:t'] },
					flight
				);
				await clear(runtime);
				expect(await write).toBe('not-kept');
				flight.settle({ stored: null });
				await land();
				expect(await store_get(runtime, '/p/')).toBeNull();
				warn.mockRestore();
			}
		);

		it('a put that fails and lands after its take-back and a later clear, for a render no publish made stale, stores nothing (#3089)', async () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const { store, land, fenced } = late_put_store(kind);
			const runtime = install({ store });
			const flight = open('/p/');
			expect(
				await store_render(runtime, '/p/', page_entry(), { ttl: 10, tags: ['s:t'] }, flight)
			).toBe('not-kept');
			flight.settle({ stored: null });
			await vi.waitFor(() => expect(fenced()).toBe(true));
			await invalidate_tags(['s:t'], runtime);
			await land();
			expect(await store_get(runtime, '/p/')).toBeNull();
			warn.mockRestore();
		});
	});

	it('a subclass of the Valkey store that keeps its pages under its own keys stores and serves a render through them (#3089)', async () => {
		const server = fake_valkey();
		const runtime = install({ store: new TenantStore(server) });
		const flight = open('/p/');
		expect(
			await store_render(runtime, '/p/', page_entry(), { ttl: 10, tags: ['s:t'] }, flight)
		).toBe('kept');
		flight.settle({ stored: null });
		expect(server.data.has('og:a:tenant:/p/')).toBe(true);
		expect(await store_get(runtime, '/p/')).not.toBeNull();
	});

	it('a subclass of the Valkey store that keeps its pages under its own keys has a failed put’s page taken back out under those keys (#3089)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const server = fake_valkey();
		const store = new TenantStore({
			...server,
			async eval(script, ...rest) {
				const out = await server.eval!(script, ...rest);
				if (script === PUT_SCRIPT) throw new Error('the reply was lost after the put landed');
				return out;
			}
		});
		const runtime = install({ store });
		const flight = open('/p/');
		expect(
			await store_render(runtime, '/p/', page_entry(), { ttl: 10, tags: ['s:t'] }, flight)
		).toBe('not-kept');
		flight.settle({ stored: null });
		await vi.waitFor(() => expect(server.data.has('og:a:tenant:/p/')).toBe(false));
		expect([...server.data.keys()].some((key) => key.startsWith('og:f:'))).toBe(true);
		warn.mockRestore();
	});

	/** A fake server whose put script lands, and then loses its reply, while `lose` is set. */
	const losing_server = () => {
		const server = fake_valkey();
		const client = {
			...server,
			lose: false,
			async eval(script: string, ...rest: unknown[]) {
				const out = await server.eval!(script, ...rest);
				if (client.lose && script === PUT_SCRIPT) throw new Error('the reply was lost');
				return out;
			}
		};
		return { server, client };
	};
	const unfenced_said = (warn: { mock: { calls: unknown[][] } }) =>
		warn.mock.calls.filter((args) => String(args[0]).includes('postrender_put_unfenced')).length;

	it('a subclass whose put drops the options it was given is told once that its puts are not fenced, and its failed put is still taken back out (#3089)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		class DroppingStore extends ValkeyStore {
			override put(key: string, entry: PostrenderEntry, options: PostrenderPutOptions) {
				return super.put(key, entry, { ttl: options.ttl, tags: options.tags });
			}
		}
		const { server, client } = losing_server();
		const runtime = install({ store: new DroppingStore(client) });
		const before = Date.now();
		for (const key of ['/a/', '/b/']) {
			const flight = open(key);
			expect(
				await store_render(runtime, key, page_entry(), { ttl: 10, tags: ['s:t'] }, flight)
			).toBe('kept');
			flight.settle({ stored: null });
		}
		expect(unfenced_said(warn)).toBe(1);
		expect(String(warn.mock.calls.find((a) => String(a[0]).includes('unfenced'))![0])).toContain(
			'DroppingStore'
		);
		const at = server.expiry.get('og:a:/a/')!;
		expect(at - before).toBeGreaterThanOrEqual(10_000);
		expect(Date.now() + 10_000 - at).toBeGreaterThanOrEqual(0);
		client.lose = true;
		const flight = open('/c/');
		expect(
			await store_render(runtime, '/c/', page_entry(), { ttl: 10, tags: ['s:t'] }, flight)
		).toBe('not-kept');
		flight.settle({ stored: null });
		await vi.waitFor(() => expect(server.data.has('og:a:/c/')).toBe(false));
		expect([...server.data.keys()].some((key) => key.startsWith('og:f:'))).toBe(false);
		expect(unfenced_said(warn)).toBe(1);
		warn.mockRestore();
	});

	it('a subclass whose put passes on another TTL keeps that TTL, unfenced, and is told once to pass its options through (#3089)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		class ShortStore extends ValkeyStore {
			override put(key: string, entry: PostrenderEntry, options: PostrenderPutOptions) {
				return super.put(key, entry, { ...options, ttl: 5 });
			}
		}
		const { server, client } = losing_server();
		const runtime = install({ store: new ShortStore(client) });
		const before = Date.now();
		const flight = open('/a/');
		expect(
			await store_render(runtime, '/a/', page_entry(), { ttl: 30, tags: ['s:t'] }, flight)
		).toBe('kept');
		flight.settle({ stored: null });
		const at = server.expiry.get('og:a:/a/')!;
		expect(at - before).toBeGreaterThanOrEqual(5_000);
		expect(Date.now() + 5_000 - at).toBeGreaterThanOrEqual(0);
		expect(unfenced_said(warn)).toBe(1);
		client.lose = true;
		const failed = open('/b/');
		expect(
			await store_render(runtime, '/b/', page_entry(), { ttl: 30, tags: ['s:t'] }, failed)
		).toBe('not-kept');
		failed.settle({ stored: null });
		await vi.waitFor(() => expect(server.data.has('og:a:/b/')).toBe(false));
		expect([...server.data.keys()].some((key) => key.startsWith('og:f:'))).toBe(false);
		warn.mockRestore();
	});

	it('a page that has expired by the store’s clock when its put arrives is not kept, and says the app’s clock is behind (#3089)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const runtime = install({ store: new ValkeyStore(fake_valkey(2000)) });
		const flight = open('/p/');
		expect(
			await store_render(runtime, '/p/', page_entry(), { ttl: 1, tags: ['s:t'] }, flight)
		).toBe('not-kept');
		flight.settle({ stored: null });
		const said = warn.mock.calls.flat().map((a) => (a instanceof Error ? a.message : String(a)));
		expect(said.join('\n')).toContain('postrender_put_expired');
		expect(said.join('\n')).toContain('clock is behind');
		expect(await store_get(runtime, '/p/')).toBeNull();
		warn.mockRestore();
	});

	it('store failures never throw through store_get/put', async () => {
		const runtime = install({
			store: {
				get: () => Promise.reject(new Error('down')),
				put: () => Promise.reject(new Error('down')),
				evict: () => Promise.reject(new Error('down')),
				evictWhere: () => Promise.reject(new Error('down'))
			}
		});
		expect(await store_get(runtime, '/x/')).toBeNull();
		await expect(store_put(runtime, '/x/', page_entry(), { ttl: 10 })).resolves.toBe(false);
	});

	it('the latest handle made is the server’s runtime; none made is the memory default', () => {
		const fallback = current_runtime();
		expect(fallback.edges).toEqual([]);
		expect(current_runtime()).toBe(fallback); // one default, kept
		const store = new MemoryStore();
		const first = install({ store });
		expect(current_runtime()).toBe(first);
		expect(first.store).toBe(store);
		const second = install({}); // dev re-evaluates hooks.server.ts: the new handle replaces it
		expect(current_runtime()).toBe(second);
		expect(second.store).not.toBe(store);
	});

	it('warns ONCE when edges are configured over the per-instance memory default', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const edge: EdgeAdapter = {
			name: 'e',
			headers: () => ({}),
			purgeUrl: async () => {},
			purgeWhere: async () => {}
		};
		install({ edge: [edge] });
		const first = warn.mock.calls.filter((c) => String(c[0]).includes('other replicas')).length;
		install({ edge: [edge] });
		const second = warn.mock.calls.filter((c) => String(c[0]).includes('other replicas')).length;
		expect(first).toBe(1);
		expect(second).toBe(1); // once per process, never nagging
		warn.mockRestore();
	});

	it('invalidate fans out to store + every edge; one edge down never throws', async () => {
		const calls: string[] = [];
		const edge = (name: string, fail = false): EdgeAdapter => ({
			name,
			headers: () => ({}),
			purgeUrl: async (url) => {
				calls.push(`${name}:url:${url}`);
				if (fail) throw new Error('edge down');
			},
			purgeWhere: async ({ prefix }) => {
				calls.push(`${name}:prefix:${prefix}`);
				if (fail) throw new Error('edge down');
			}
		});
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const runtime = install({ edge: [edge('a'), edge('b', true)] });
		await store_put(runtime, '/gone/', page_entry(), { ttl: 60 });
		await invalidate('/gone/');
		expect(await store_get(runtime, '/gone/')).toBeNull();
		expect(calls).toContain('a:url:/gone/');
		expect(calls).toContain('b:url:/gone/');
		await invalidateWhere({ prefix: '/fr/fr/' });
		expect(calls).toContain('a:prefix:/fr/fr');
		warn.mockRestore();
	});

	it('a store that throws is reported as the store, and the rest of the invalidation still runs', async () => {
		const purged: string[] = [];
		const edge: EdgeAdapter = {
			name: 'cdn',
			headers: () => ({}),
			purgeUrl: async (url) => void purged.push(url),
			purgeWhere: async ({ prefix }) => void purged.push(`prefix:${prefix}`)
		};
		const broken: PostrenderStore = {
			get: async () => null,
			put: async () => {},
			evict: () => Promise.reject(new Error('store down')),
			evictWhere: () => {
				throw new Error('store down'); // even a synchronous throw
			},
			evictByTag: async (tag) => {
				if (tag === 's:bad:1') throw new Error('store down');
				return ['/good/'];
			}
		};
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const said = () => warn.mock.calls.map((c) => String(c[0]));
		const runtime = install({ store: broken, edge: [edge] });

		// tags: the failing one is named, the other still evicts and its page is purged at the edge
		expect(await invalidate_tags(['s:bad:1', 's:good:1'], runtime)).toEqual(['/good/']);
		expect(purged).toEqual(['/good/']);
		expect(said()).toContainEqual(expect.stringContaining('the store failed to evict tag s:bad:1'));
		// the shared `invalidate` hook (a peer's thaw notice) throws once it has evicted what it could:
		// the peer must not answer "done" for a thaw it did not apply (#287)
		purged.length = 0;
		await expect(server.invalidate!(['s:bad:1', 's:good:1'])).rejects.toThrow('store down');
		expect(purged).toEqual(['/good/']);

		// a url and a prefix: the edge still purges, and the warning blames the store, not an edge
		await invalidate('/x/');
		await invalidateWhere({ prefix: '/fr/' });
		expect(purged).toContain('/x/');
		expect(purged).toContain('prefix:/fr');
		expect(said()).toContainEqual(expect.stringContaining('the store failed to evict /x/'));
		expect(said()).toContainEqual(expect.stringContaining('the store failed to evict prefix /fr'));
		expect(said().some((s) => s.includes('edge'))).toBe(false);
		warn.mockRestore();
	});
});

// ── observed purity ────────────────────────────────────────────────────────────────────────────

type AnyEvent = {
	cookies: {
		get: (n: string) => string | undefined;
		getAll: () => { name: string; value: string }[];
		set: (n: string, v: string, o: unknown) => void;
		delete: (n: string, o: unknown) => void;
	};
	locals: Record<string, unknown>;
	request: Request;
	url: URL;
	fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
	getClientAddress: () => string;
	platform: Record<string, unknown>;
};

function fake_event(init?: {
	cookies?: Record<string, string>;
	locals?: Record<string, unknown>;
	headers?: Record<string, string>;
	platform?: Record<string, unknown>;
}): AnyEvent {
	const jar = new Map(Object.entries(init?.cookies ?? {}));
	return {
		url: new URL('http://x/'),
		fetch: async () => new Response('{}'),
		getClientAddress: () => '203.0.113.7',
		platform: init?.platform ?? {},
		cookies: {
			get: (n: string) => jar.get(n),
			getAll: () => [...jar].map(([name, value]) => ({ name, value })),
			set: (n: string, v: string) => void jar.set(n, v),
			delete: (n: string) => void jar.delete(n)
		},
		locals: init?.locals ?? {},
		request: new Request('http://x/', { headers: init?.headers })
	};
}

const observer = startPlugin(defineServer({}), { name: 'observe-test' });
/** The observation of `event` (its request's facts made fresh with it). */
const observe = (event: AnyEvent) =>
	observe_event({
		event: event as never,
		facts: observer.app.facts(event.request),
		app: observer.app as never
	});

describe('postrender/observe', () => {
	it('default-valued reads still store (the canonical render)', () => {
		const event = fake_event({ locals: { user: {}, flags: [], nothing: null } });
		const obs = observe(event);
		event.cookies.get('consent'); // absent → undefined = default
		const _user = event.locals.user; // {} = default
		const _flags = event.locals.flags; // [] = default
		expect(obs.disqualified_by).toBeNull();
		expect(obs.wrote_cookie).toBe(false);
	});

	it('a NON-default cookie read disqualifies, named', () => {
		const event = fake_event({ cookies: { session: 'abc' } });
		const obs = observe(event);
		event.cookies.get('session');
		expect(obs.disqualified_by).toBe('cookie:session');
	});

	it('a cookie WRITE disqualifies', () => {
		const event = fake_event();
		const obs = observe(event);
		event.cookies.set('theme', 'dark', { path: '/' });
		expect(obs.wrote_cookie).toBe(true);
	});

	it('personalization headers disqualify; delivery plumbing does not', () => {
		const event = fake_event({ headers: { 'accept-language': 'fr', host: 'x' } });
		const obs = observe(event);
		event.request.headers.get('host');
		expect(obs.disqualified_by).toBeNull();
		event.request.headers.get('Accept-Language');
		expect(obs.disqualified_by).toBe('header:accept-language');
	});

	it('a populated locals read disqualifies, named', () => {
		const event = fake_event({ locals: { user: { id: 7 } } });
		const obs = observe(event);
		const _user = event.locals.user;
		expect(obs.disqualified_by).toBe('locals.user');
	});

	it("the reason lands in the request's read set; the first one wins", () => {
		const event = fake_event({ cookies: { session: 'abc' }, locals: { user: { id: 7 } } });
		const obs = observe(event);
		event.cookies.get('session');
		const _user = event.locals.user;
		expect(observer.app.facts(event.request).reads.perVisitor).toBe('cookie:session');
		expect(obs.disqualified_by).toBe('cookie:session');
	});

	describe('every way a render reaches the visitor is a per-visitor read', () => {
		const personal = {
			cookie: 'session=alice',
			authorization: 'Bearer alice',
			'x-forwarded-for': '203.0.113.7'
		};
		const cases: [string, Parameters<typeof fake_event>[0], (e: AnyEvent) => unknown][] = [
			[
				'a function-valued locals entry (a session getter)',
				{ locals: { auth: async () => ({ user: 'alice' }) } },
				(e) => (e.locals.auth as () => Promise<unknown>)()
			],
			['`in` on locals', { locals: { user: { id: 7 } } }, (e) => 'user' in e.locals],
			['the keys of locals', { locals: { user: { id: 7 } } }, (e) => Object.keys(e.locals)],
			[
				'a copy of the request headers',
				{ headers: personal },
				(e) => new Request('http://api.example/me', { headers: e.request.headers })
			],
			[
				'the request headers as entries',
				{ headers: personal },
				(e) => Object.fromEntries(e.request.headers)
			],
			[
				'a clone of the request',
				{ headers: personal },
				(e) => e.request.clone().headers.get('cookie')
			],
			[
				'`has` on a personal header',
				{ headers: personal },
				(e) => e.request.headers.has('authorization')
			],
			[
				'the client address header',
				{ headers: personal },
				(e) => e.request.headers.get('x-forwarded-for')
			],
			[
				'the forwarded host',
				{ headers: { 'x-forwarded-host': 'other.example' } },
				(e) => e.request.headers.get('x-forwarded-host')
			],
			[
				'a geo header',
				{ headers: { 'x-geo-country': 'DE' } },
				(e) => e.request.headers.get('x-geo-country')
			],
			['the client address', {}, (e) => e.getClientAddress()],
			[
				'per-request platform data',
				{ platform: { geo: { country: 'DE' } } },
				(e) => (e.platform.geo as { country: string }).country
			],
			[
				'a fetch to its own origin that carries the visitor’s cookies',
				{ headers: personal },
				(e) => e.fetch('/api/me')
			]
		];
		for (const [name, init, read] of cases)
			it(name, async () => {
				const event = fake_event(init);
				const obs = observe(event);
				await read(event);
				expect(obs.disqualified_by).not.toBeNull();
			});

		it('reads that are the same for every visitor still store', async () => {
			const event = fake_event({
				headers: { host: 'x', accept: 'text/html' },
				platform: { env: { API: 'k' }, context: { waitUntil: () => {} } }
			});
			const obs = observe(event);
			Object.fromEntries(event.request.headers);
			const _api = (event.platform.env as { API: string }).API;
			const _wait_until = (event.platform.context as { waitUntil: unknown }).waitUntil;
			await event.fetch('/api/public');
			await event.fetch('http://other.example/feed');
			expect(obs.disqualified_by).toBeNull();
		});
	});

	it('a reason already in the read set (a flag read) is what the observation reports', () => {
		const event = fake_event();
		observer.app.perVisitor(event.request, 'flag:hero');
		expect(observe(event).disqualified_by).toBe('flag:hero');
	});
});

// ── serve-time stitching: the balanced scanner + splicer ───────────────────────────────────────

describe('postrender/stitch', () => {
	const hole = (endpoint: string, inner: string, marked = true) =>
		`<ogygia-region entry="" render="defer" when="load"${marked ? ' stitch=""' : ''} endpoint="${endpoint}">${inner}</ogygia-region>`;

	it('finds top-level stitch holes, unescaping the endpoint', async () => {
		const html = `<main>${hole('/__ogygia__?id=a&amp;props=p&amp;exp=9&amp;sig=s', '<p>fb</p>')}</main>`;
		const holes = find_stitch_holes(html);
		expect(holes).toHaveLength(1);
		expect(holes[0].endpoint).toBe('/__ogygia__?id=a&props=p&exp=9&sig=s');
	});

	it('handles NESTED regions inside the fallback (balanced, not lazy)', () => {
		const inner = `<ogygia-region entry="x" wake="load">island</ogygia-region>`;
		const html = `${hole('/e?a=1', `<p>fb</p>${inner}`)}<footer>after</footer>`;
		const holes = find_stitch_holes(html);
		expect(holes).toHaveLength(1);
		expect(html.slice(holes[0].end)).toBe('<footer>after</footer>');
	});

	it('ignores unmarked regions', () => {
		expect(find_stitch_holes(hole('/e', 'fb', false))).toHaveLength(0);
	});

	it('reads region tags as a browser does: a quoted `>`, any case, single quotes, not in a comment, not a value', () => {
		const html = `<!-- <ogygia-region stitch="edge" endpoint="/gone"></ogygia-region> --><ogygia-region class="stitch" endpoint="/no">fb</ogygia-region><ogygia-region data-note="a>b" STITCH='edge' ENDPOINT='/e?a=1&amp;b=2'>fb</ogygia-region>`;
		const holes = find_stitch_holes(html);
		expect(holes.map((h) => [h.endpoint, h.mode])).toEqual([['/e?a=1&b=2', 'edge']]);
		expect(html.slice(holes[0].start, holes[0].end)).toBe(
			"<ogygia-region data-note=\"a>b\" STITCH='edge' ENDPOINT='/e?a=1&amp;b=2'>fb</ogygia-region>"
		);
	});

	it('splices renders in place; nested islands land under a neutral display:contents div', async () => {
		const html = `<a>${hole('/e1?x=1', 'fb1')}</a><b>${hole('/e2?x=2', 'fb2')}</b>`;
		const out = await stitch_html(html, async (e) => `<h1>fresh:${e}</h1>`);
		expect(out).toContain(
			'<a><div style="display:contents" data-og-stitched=""><h1>fresh:/e1?x=1</h1></div></a>'
		);
		expect(out).toContain(
			'<b><div style="display:contents" data-og-stitched=""><h1>fresh:/e2?x=2</h1></div></b>'
		);
		expect(out).not.toContain('fb1');
	});

	it('FAIL-OPEN: a null/throwing render keeps that hole verbatim, others still splice', async () => {
		const html = hole('/dead', 'fallback-stays') + hole('/alive', 'fb2');
		const out = await stitch_html(html, async (e) => (e === '/dead' ? null : '<p>ok</p>'));
		expect(out).toContain('fallback-stays');
		expect(out).toContain('render="defer"'); // the dead hole still client-fetches
		expect(out).toContain('<p>ok</p>');
		const thrown = await stitch_html(html, async (e) => {
			if (e === '/dead') throw new Error('upstream down');
			return '<p>ok</p>';
		});
		expect(thrown).toContain('fallback-stays');
		expect(thrown).toContain('<p>ok</p>');
	});
});

// ── edge adapters: REAL request shapes through a stubbed fetch ─────────────────────────────────

describe('edge adapters', () => {
	const captured: { url: string; init: RequestInit }[] = [];
	beforeEach(() => {
		captured.length = 0;
		vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
			captured.push({ url: String(url), init: init ?? {} });
			return new Response('{}', { status: 201 });
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('akamai: EdgeGrid-signed Fast Purge by url + prefix tag; headers stamp prefix tags', async () => {
		const edge = new AkamaiEdge({
			host: 'akab-test.purge.akamaiapis.net',
			clientToken: 'ct',
			clientSecret: 'cs',
			accessToken: 'at',
			site: 'https://www.example.com'
		});
		const headers = edge.headers({ url: '/fr/fr/solar/', ttl: 3600 });
		expect(headers['edge-cache-tag']).toBe('p:/, p:/fr, p:/fr/fr, p:/fr/fr/solar');
		expect(headers['cache-control']).toContain('s-maxage=3600');

		await edge.purgeUrl('/fr/fr/solar/');
		expect(captured[0].url).toContain('/ccu/v3/invalidate/url/production');
		expect(JSON.parse(String(captured[0].init.body))).toEqual({
			objects: ['https://www.example.com/fr/fr/solar/']
		});
		const auth = (captured[0].init.headers as Record<string, string>).authorization;
		expect(auth).toMatch(
			/^EG1-HMAC-SHA256 client_token=ct;access_token=at;timestamp=\d{8}T\d\d:\d\d:\d\d\+0000;nonce=[0-9a-f-]{36};signature=[A-Za-z0-9+/=]+$/
		);

		const fields = Object.fromEntries(
			auth
				.slice('EG1-HMAC-SHA256 '.length)
				.split(';')
				.map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)])
		);
		const url = new URL(captured[0].url);
		const auth_prefix = auth.slice(0, auth.indexOf('signature='));
		const content_hash = createHash('sha256')
			.update(String(captured[0].init.body))
			.digest('base64');
		const data = [
			'POST',
			'https',
			'akab-test.purge.akamaiapis.net',
			url.pathname + url.search,
			'',
			content_hash,
			auth_prefix
		].join('\t');
		const key = createHmac('sha256', 'cs').update(fields.timestamp).digest('base64');
		expect(fields.signature).toBe(createHmac('sha256', key).update(data).digest('base64'));

		await edge.purgeWhere({ prefix: '/fr/fr/' });
		expect(captured[1].url).toContain('/ccu/v3/invalidate/tag/production');
		expect(JSON.parse(String(captured[1].init.body))).toEqual({ objects: ['p:/fr/fr'] });
	});

	it('cloudfront: SigV4-signed CreateInvalidation; prefix becomes path + wildcard', async () => {
		const edge = new CloudFrontEdge({
			distributionId: 'E123',
			accessKeyId: 'AKIA',
			secretAccessKey: 'shh'
		});
		expect(edge.headers({ url: '/x/', ttl: 60 })).toEqual({});

		await edge.purgeWhere({ prefix: '/fr/fr' });
		expect(captured[0].url).toContain('/2020-05-31/distribution/E123/invalidation');
		const body = String(captured[0].init.body);
		expect(body).toContain('<Path>/fr/fr</Path>');
		expect(body).toContain('<Path>/fr/fr/*</Path>');
		const h = captured[0].init.headers as Record<string, string>;
		expect(h.authorization).toMatch(
			/^AWS4-HMAC-SHA256 Credential=AKIA\/\d{8}\/us-east-1\/cloudfront\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/
		);
		expect(h['x-amz-content-sha256']).toMatch(/^[0-9a-f]{64}$/);
	});

	it('cloudfront: the root prefix is one wildcard, never //*', async () => {
		const edge = new CloudFrontEdge({
			distributionId: 'E1',
			accessKeyId: 'A',
			secretAccessKey: 's'
		});
		await edge.purgeWhere({ prefix: '/' });
		const body = String(captured[0].init.body);
		expect(body).toContain('<Quantity>1</Quantity><Items><Path>/*</Path></Items>');
	});

	it('cloudfront: a path is escaped for the XML it is sent in', async () => {
		const edge = new CloudFrontEdge({
			distributionId: 'E1',
			accessKeyId: 'A',
			secretAccessKey: 's'
		});
		await edge.purgeUrl('/a&b');
		expect(String(captured[0].init.body)).toContain('<Path>/a&amp;b</Path>');
	});

	it('the URL purges of one invalidation reach each edge as one call', async () => {
		const edge = new CloudFrontEdge({
			distributionId: 'E1',
			accessKeyId: 'A',
			secretAccessKey: 's'
		});
		await Promise.all(
			['/a', '/b', '/c'].map((u) => Promise.resolve().then(() => edge.purgeUrl(u)))
		);
		expect(captured).toHaveLength(1);
		expect(String(captured[0].init.body)).toContain('<Quantity>3</Quantity>');
	});
});

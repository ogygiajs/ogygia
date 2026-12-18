/**
 * The postrender plugin as core sees it: its Vite value (name, normalized options, the `postrender`
 * key it claims inside Kit's `config`) and its server realm started the way the handle starts it —
 * the shared hooks it calls (`invalidated`) and answers (`lastBuild`).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { clearRouteConfig, setPageRouteConfig, startPlugin } from '@ogygia/core/plugin/testing';
import { register_hooks, ask } from '../../core/src/plugin/hooks.ts';
import type { PluginDefinition } from '@ogygia/compiler/vite';
import { postrender as postrenderPlugin } from '../src/vite.ts';
import server, { type PostrenderServerOptions } from '../src/server.ts';
import { postrender } from '../src/index.ts';
import { install, mark_handled, reset_for_tests } from '../src/registry.ts';
import { MemoryStore } from '../src/memory-store.ts';
import type { PostrenderEntry, PostrenderStore } from '../src/types.ts';
import { find_plugins, resolve_plugins } from '../../compiler/src/vite/plugin-api.ts';
import { datashake } from '@ogygia/datashake/vite';
import { fileURLToPath } from 'node:url';

const POSTRENDER_APP = fileURLToPath(new URL('../e2e/app', import.meta.url));

/** the definition `definePlugin` put on the Vite plugin */
const definition = (plugin: ReturnType<typeof postrenderPlugin>) =>
	(plugin as unknown as Record<symbol, PluginDefinition<PostrenderServerOptions>>)[
		Symbol.for('ogygia.plugin')
	];

// The server half reads Kit's `$app/env`; outside an app, nothing is building and this is no dev server.
vi.mock('$app/env', () => ({ building: false, dev: false, version: 'test' }));

describe('postrender() — the vite value', () => {
	it('names the package and normalizes its options', () => {
		const plugin = postrenderPlugin();
		const options = (o?: Parameters<typeof postrenderPlugin>[0]) =>
			definition(postrenderPlugin(o)).options;
		expect(plugin.name).toBe('@ogygia/postrender');
		expect(options()).toEqual({ ttl: 86400, default: true });
		expect(options({ ttl: 999_999 })?.ttl).toBe(86400);
		expect(options({ ttl: 0 })?.ttl).toBe(1);
		expect(options({ ttl: 12.7 })?.ttl).toBe(12);
		expect(options({ default: false })?.default).toBe(false);
	});

	it('a ttl that is not a number fails the config, never a page that misses forever', () => {
		expect(() => postrenderPlugin({ ttl: Number.NaN })).toThrow(
			expect.objectContaining({ code: 'postrender_ttl_invalid' })
		);
	});

	it('its build hook claims the `postrender` key inside Kit’s `config`', () => {
		const keys: string[] = [];
		definition(postrenderPlugin()).build!({
			root: '/',
			routesDir: '/src/routes',
			dev: true,
			routeConfig: (k) => void keys.push(k),
			foreignHydrate: () => {},
			macro: () => {},
			markup: () => ({ transform: () => null }),
			events: () => {},
			measure: () => {},
			files: () => {},
			pageModules: () => {},
			pageReads: () => {},
			transform: () => {},
			stayed: () => {},
			exports: { map: () => Promise.resolve(null) },
			pinnedImports: () => () => false,
			regions: { names: () => ({}), hosts: () => new Map(), whyStayed: () => [] },
			definers: () => {},
			prescan: () => {}
		});
		expect(keys).toEqual(['postrender']);
	});

	it('listed without datashake() it fails the build, naming the line to add; beside it, seeds are shaped', async () => {
		await expect(find_plugins([postrenderPlugin()])).rejects.toMatchObject({
			code: 'plugin_needs_plugin'
		});
		await expect(find_plugins([postrenderPlugin()])).rejects.toThrow(
			/`@ogygia\/postrender` needs `datashake\(\)`.*`@ogygia\/datashake\/vite`/
		);
		const found = await find_plugins([postrenderPlugin(), datashake()]);
		expect(resolve_plugins(found, POSTRENDER_APP, true).page_reads).not.toBeNull();
	});
});

describe('the server realm, started', () => {
	const options: PostrenderServerOptions = { ttl: 60, default: true };
	const { app, ctx } = startPlugin(server, { name: '@ogygia/postrender', options });
	afterEach(() => reset_for_tests());

	// A successful form post on a page with a stored copy: the redirect's GET comes right after the
	// response, and must not get the copy from before the post.
	it('a POST evicts its page before its response goes out: the GET right after renders fresh (#283)', async () => {
		const store = new MemoryStore();
		const evict = store.evict.bind(store);
		// a remote store: an evict is a 200 ms round trip
		store.evict = async (key) => {
			await new Promise((r) => setTimeout(r, 200));
			return evict(key);
		};
		const runtime = install({ store });
		const before: PostrenderEntry = {
			kind: 'page',
			html: '<p>cart: empty</p>',
			headers: { 'content-type': 'text/html' },
			created: Date.now()
		};
		await store.put('/cart/', before, { ttl: 60, tags: [] });

		const post = ctx(new Request('http://x.test/cart/', { method: 'POST' }));
		mark_handled(post.event, runtime);
		await server.page?.(post);
		await server.response?.(
			post,
			new Response(null, { status: 303, headers: { location: '/cart/' } })
		);
		await server.done?.(post);

		// the browser follows the 303 at once
		const jar = {
			get: () => undefined,
			getAll: () => [],
			set: () => {},
			delete: () => {}
		};
		const get = ctx(new Request('http://x.test/cart/'), { cookies: jar as never });
		mark_handled(get.event, runtime);
		const answered = await server.page?.(get);
		await server.done?.(get);
		expect(answered).toBeUndefined(); // a miss: the page renders fresh, with the post applied
	});

	it('an invalidation announces what it dropped through the shared `invalidated` hook', async () => {
		const heard: (string[] | 'all')[] = [];
		const leave = register_hooks({
			invalidated: (tags: string[] | 'all') => void heard.push(tags)
		});
		try {
			await postrender.invalidate('/x');
			await postrender.invalidateWhere({ prefix: '/a/' });
			await Promise.resolve();
			expect(heard).toEqual([['p:/x'], 'all']);
		} finally {
			leave();
		}
	});

	it('a decoded path announces the same page tag as the key it evicted', async () => {
		const heard: (string[] | 'all')[] = [];
		const leave = register_hooks({
			invalidated: (tags: string[] | 'all') => void heard.push(tags)
		});
		try {
			await postrender.invalidate('/a b/');
			await Promise.resolve();
			expect(heard).toEqual([['p:/a%20b/']]);
		} finally {
			leave();
		}
	});

	// A render's store write is out when a publish evicts its page: the write lands after the evict,
	// and the render (now stale) takes its page back out. A GET between the two must not get it.
	it('a page written after a publish evicted it is never served while it is taken back out', async () => {
		const store = new MemoryStore();
		const held: Array<() => void> = [];
		const hold =
			<A extends unknown[], R>(op: (...a: A) => Promise<R>) =>
			(...a: A) =>
				new Promise<R>((r) => held.push(() => r(op(...a))));
		const real_put = store.put.bind(store);
		const real_evict = store.evict.bind(store);
		const runtime = install({ store });
		const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
		const get = () => {
			const c = ctx(new Request('http://x.test/news/'), { cookies: jar as never });
			mark_handled(c.event, runtime);
			return c;
		};

		// (the boot's deploy check, done: its marker write is not the render's)
		await ask.lastBuild('test');
		// a visitor's render of /news/ is stored: its write to a remote store is slow
		store.put = hold(real_put);
		const first = get();
		expect(await server.page?.(first)).toBeUndefined();
		const html = '<html><head></head><body><p>news: before</p></body></html>';
		const responded = server.response?.(
			first,
			new Response(html, { headers: { 'content-type': 'text/html' } })
		);
		await new Promise((r) => setTimeout(r, 0));
		expect(held).toHaveLength(1); // the write is out
		// the editor publishes /news/: its evict runs (there is nothing stored yet)
		await postrender.invalidate('/news/');
		// the write lands now, after the evict; the render, stale, takes it back out (slow too)
		store.evict = hold(real_evict);
		held.shift()!();
		await new Promise((r) => setTimeout(r, 0));
		expect(held).toHaveLength(1); // the evict is out
		// a GET in between: the copy in the store is the page from before the publish
		const second = get();
		const answered = await server.page?.(second);
		await server.done?.(second);
		expect(answered).toBeUndefined(); // a miss: it renders the page as it is now
		held.shift()!();
		await responded;
		await server.done?.(first);
	});

	it('a render skipped because an evict of its page is out reports the reason evict-out', async () => {
		const store = new MemoryStore();
		const evicting = Promise.withResolvers<void>();
		const evict = store.evict.bind(store);
		store.evict = (key) => evicting.promise.then(() => evict(key));
		const runtime = install({ store });
		const skips: unknown[] = [];
		vi.spyOn(app, 'devtools').mockImplementation((event) => {
			if ('op' in event && event.op === 'skip') skips.push(event);
		});
		const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
		await ask.lastBuild('test');
		const cleared = postrender.invalidate('/news/');
		const visit = ctx(new Request('http://x.test/news/'), { cookies: jar as never });
		mark_handled(visit.event, runtime);
		expect(await server.page?.(visit)).toBeUndefined();
		await server.response?.(
			visit,
			new Response('<html><head></head><body><p>news</p></body></html>', {
				headers: { 'content-type': 'text/html' }
			})
		);
		await server.done?.(visit);
		expect(skips).toEqual([
			{
				domain: 'server',
				name: 'server.postrender',
				op: 'skip',
				url: '/news/',
				reason: 'evict-out'
			}
		]);
		evicting.resolve();
		await cleared;
	});

	/** A store that answers its calls for `/news/` out of order: each one waits until the test
	 *  lands it (a get reads, a put writes, an evict deletes), then until the test answers it. Its
	 *  other calls (the deploy check's) land and answer at once. */
	function reordering_store() {
		const kept = new Map<string, PostrenderEntry>();
		type Call = { op: 'get' | 'put' | 'evict'; html: string; land(): void; answer(): void };
		const calls: Call[] = [];
		const held = <T>(op: Call['op'], key: string, entry?: PostrenderEntry): Promise<T> => {
			const now = () => {
				if (op === 'put') kept.set(key, entry!);
				if (op === 'evict') kept.delete(key);
				return (op === 'get' ? (kept.get(key) ?? null) : undefined) as T;
			};
			if (key !== '/news/') return Promise.resolve(now());
			return new Promise<T>((resolve) => {
				let read: T;
				calls.push({
					op,
					html: entry?.kind === 'page' ? entry.html : '',
					land: () => void (read = now()),
					answer: () => {
						calls.splice(calls.indexOf(call), 1);
						resolve(read);
					}
				});
				const call = calls[calls.length - 1]!;
			});
		};
		const store: PostrenderStore = {
			get: (key) => held('get', key),
			put: (key, entry) => held('put', key, entry),
			evict: (key) => held('evict', key),
			evictWhere: async () => {},
			evictByTag: async () => []
		};
		/** The call out with `op` (and, for a put, whose page says `says`), or undefined. */
		const out = (op: Call['op'], says = '') =>
			calls.find((c) => c.op === op && c.html.includes(says));
		const stored = () => {
			const entry = kept.get('/news/');
			return entry?.kind === 'page' ? entry.html : null;
		};
		return { store, out, stored };
	}
	const flush = () => new Promise((r) => setTimeout(r, 0));
	const page = (say: string) =>
		new Response(`<html><head></head><body><p>news: ${say}</p></body></html>`, {
			headers: { 'content-type': 'text/html' }
		});

	it('a GET that comes after a publish answered never gets the page from before it, though its read answers after the take-back did (#2920)', async () => {
		const { store, out } = reordering_store();
		const runtime = install({ store });
		const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
		const get = () => {
			const c = ctx(new Request('http://x.test/news/'), { cookies: jar as never });
			mark_handled(c.event, runtime);
			return c;
		};
		await ask.lastBuild('test');
		// a visitor's render of /news/ misses and renders; its write is out
		const first = get();
		const missed = server.page?.(first);
		await flush();
		out('get')!.land();
		out('get')!.answer();
		expect(await missed).toBeUndefined();
		const responded = server.response?.(first, page('before'));
		await flush();
		const write = out('put', 'before')!;
		// the editor publishes /news/: the render goes stale, the evict lands and answers
		const cleared = postrender.invalidate('/news/');
		await flush();
		out('evict')!.land();
		out('evict')!.answer();
		await cleared;
		// the old write lands after the evict; the render sends its take-back
		write.land();
		write.answer();
		await flush();
		const take_back = out('evict')!;
		// a second visitor asks after the publish answered: their get reads the old page first
		const second = get();
		const asked = server.page?.(second);
		await flush();
		const read = out('get')!;
		read.land();
		// the take-back lands and answers before the get's answer comes back
		take_back.land();
		take_back.answer();
		await responded;
		await server.done?.(first);
		read.answer();
		const answered = await asked;
		await server.done?.(second);
		expect(answered).toBeUndefined(); // a miss: the page renders as it is now
	});

	it('the render after a publish is never answered as stored while the take-back of a write from before it can still take it out, and the next render stays stored (#2921)', async () => {
		const { store, out, stored } = reordering_store();
		const runtime = install({ store });
		const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
		const get = () => {
			const c = ctx(new Request('http://x.test/news/'), { cookies: jar as never });
			mark_handled(c.event, runtime);
			return c;
		};
		const miss = async (c: ReturnType<typeof get>) => {
			const missed = server.page?.(c);
			await flush();
			out('get')!.land();
			out('get')!.answer();
			return missed;
		};
		await ask.lastBuild('test');
		// a visitor's render of /news/ is stored: its write is out
		const first = get();
		expect(await miss(first)).toBeUndefined();
		const first_done = server.response?.(first, page('before'));
		await flush();
		const old_write = out('put', 'before')!;
		// a second visitor joins that render
		const second = get();
		const joined = miss(second);
		await flush();
		// the editor publishes /news/: the second visitor is let go, and renders the page again
		const cleared = postrender.invalidate('/news/');
		expect(await joined).toBeUndefined();
		out('evict')!.land();
		out('evict')!.answer();
		await cleared;
		const second_done = server.response?.(second, page('after'));
		await flush();
		// whenever the store has the new render's write, it lands and answers before the old one does
		const early = out('put', 'after');
		early?.land();
		early?.answer();
		await flush();
		old_write.land();
		old_write.answer();
		await flush();
		const take_back = out('evict')!;
		take_back.land();
		take_back.answer();
		await first_done;
		await server.done?.(first);
		await flush();
		const late = out('put', 'after');
		late?.land();
		late?.answer();
		const second_res = await second_done;
		await server.done?.(second);
		expect(second_res?.headers.get('x-ogygia-postrender')).not.toBe('stored');
		const third = get();
		expect(await miss(third)).toBeUndefined();
		const third_done = server.response?.(third, page('later'));
		await flush();
		out('put', 'later')!.land();
		out('put', 'later')!.answer();
		await third_done;
		await server.done?.(third);
		expect(stored()).toEqual(expect.stringContaining('news: later'));
	});

	it('a render whose page has an evict out answers the visitor without waiting for the evict, and stores nothing', async () => {
		const { store, out, stored } = reordering_store();
		const runtime = install({ store });
		const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
		const c = ctx(new Request('http://x.test/news/'), { cookies: jar as never });
		mark_handled(c.event, runtime);
		await ask.lastBuild('test');
		const cleared = postrender.invalidate('/news/');
		await flush();
		const evict = out('evict')!;
		const missed = server.page?.(c);
		await flush();
		out('get')!.land();
		out('get')!.answer();
		expect(await missed).toBeUndefined();
		const responded = Promise.resolve(server.response?.(c, page('after')));
		const first = await Promise.race([responded, flush().then(() => 'still waiting' as const)]);
		expect(first).not.toBe('still waiting');
		expect(out('put')).toBeUndefined();
		await server.done?.(c);
		evict.land();
		evict.answer();
		await cleared;
		await flush();
		expect(out('put')).toBeUndefined();
		expect(stored()).toBeNull();
	});

	it('a capture that fails after reading the page sends the page as rendered, and says why it was not stored', async () => {
		const runtime = install({ store: new MemoryStore() });
		await ask.lastBuild('test');
		const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
		const c = ctx(new Request('http://x.test/shop/'), { cookies: jar as never });
		mark_handled(c.event, runtime);
		expect(await server.page?.(c)).toBeUndefined();
		// an edge hole whose address is no URL: the ESI rewrite throws once the body is read
		const html =
			'<html><head></head><body><p>the shop</p><ogygia-region render="defer" stitch="edge" endpoint="http://[x">fb</ogygia-region></body></html>';
		const res = new Response(html, { headers: { 'content-type': 'text/html' } });
		const said: string[] = [];
		vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
			said.push(a.map(String).join(' '));
		});
		vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			said.push(a.map(String).join(' '));
		});
		try {
			const sent = (await server.response?.(c, res)) ?? res;
			await server.done?.(c);
			expect(await sent.text()).toContain('<p>the shop</p>');
			expect(said.some((s) => s.includes('postrender_capture_failed'))).toBe(true);
		} finally {
			vi.restoreAllMocks();
		}
	});

	it('a stored page whose stitch throws sends the page it read, and says why', async () => {
		const runtime = install({ store: new MemoryStore() });
		await ask.lastBuild('test');
		const jar = { get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} };
		// (its own path: a failed capture is said once per page)
		const c = ctx(new Request('http://x.test/shelf/'), { cookies: jar as never });
		// a hole render that throws before it hands back a promise
		(c as { renderHole: (endpoint: string) => Promise<string | null> }).renderHole = () => {
			throw new Error('no hole renderer');
		};
		mark_handled(c.event, runtime);
		expect(await server.page?.(c)).toBeUndefined();
		const html =
			'<html><head></head><body><p>the shop</p><ogygia-region render="defer" stitch="serve" endpoint="/__ogygia__?id=a">fb</ogygia-region></body></html>';
		const res = new Response(html, { headers: { 'content-type': 'text/html' } });
		const said: string[] = [];
		vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
			said.push(a.map(String).join(' '));
		});
		vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			said.push(a.map(String).join(' '));
		});
		try {
			const sent = (await server.response?.(c, res)) ?? res;
			await server.done?.(c);
			expect(await sent.text()).toContain('<p>the shop</p>');
			expect(said.some((s) => s.includes('postrender_capture_failed'))).toBe(true);
		} finally {
			vi.restoreAllMocks();
		}
	});

	it('answers `lastBuild`: nothing the first time, the previous build after that', async () => {
		expect(await ask.lastBuild('v1')).toBeUndefined();
		expect(await ask.lastBuild('v2')).toBe('v1');
	});

	it('remembers the build past the pages’ TTL: a deploy a month later still finds it', async () => {
		const puts: { key: string; ttl: number }[] = [];
		const store = new MemoryStore();
		const put = store.put.bind(store);
		store.put = (key, entry, options) => {
			puts.push({ key, ttl: options.ttl });
			return put(key, entry, options);
		};
		// (each ask is a boot: a process on the same store)
		const boot = () => install({ store });
		const now = vi.spyOn(Date, 'now');
		const t0 = Date.now();
		now.mockReturnValue(t0);
		try {
			boot();
			expect(await ask.lastBuild('v1')).toBeUndefined();
			now.mockReturnValue(t0 + 30 * 86_400_000);
			boot();
			expect(await ask.lastBuild('v1')).toBe('v1'); // the same build booting again
			now.mockReturnValue(t0 + 60 * 86_400_000);
			boot();
			expect(await ask.lastBuild('v2')).toBe('v1');
			expect(puts).toHaveLength(2);
			for (const p of puts) expect(p.ttl).toBeGreaterThan(365 * 86_400);
		} finally {
			now.mockRestore();
		}
	});
});

describe('a page rendered for one visitor is never served to another', () => {
	const options: PostrenderServerOptions = { ttl: 60, default: true };
	const { ctx } = startPlugin(server, { name: '@ogygia/postrender', options });
	afterEach(() => {
		reset_for_tests();
		clearRouteConfig();
	});

	const jar = (cookies: Record<string, string>) => ({
		get: (n: string) => cookies[n],
		getAll: () => Object.entries(cookies).map(([name, value]) => ({ name, value })),
		set: () => {},
		delete: () => {}
	});
	/** One visitor's request for /account/: the render runs `render` against the event, answers its
	 *  HTML, and the request ends. What the plugin answered first (a stored page, or nothing). */
	async function visit(
		runtime: ReturnType<typeof install>,
		who: { cookie?: string; auth?: () => Promise<{ name: string } | null> },
		render: (event: { locals: Record<string, unknown> }) => Promise<string>
	) {
		const request = new Request('http://x.test/account/', {
			headers: who.cookie ? { cookie: who.cookie } : {}
		});
		const session = who.cookie ? Object.fromEntries([who.cookie.split('=')]) : {};
		const c = ctx(request, {
			cookies: jar(session) as never,
			locals: { auth: who.auth ?? (async () => null) } as never,
			route: { id: '/account' } as never
		});
		mark_handled(c.event, runtime);
		const answered = await server.page?.(c);
		if (answered) {
			await server.done?.(c);
			return answered;
		}
		const html = `<html><head></head><body>${await render(c.event as never)}</body></html>`;
		await server.response?.(c, new Response(html, { headers: { 'content-type': 'text/html' } }));
		await server.done?.(c);
		return undefined;
	}
	const greeting = async (event: { locals: Record<string, unknown> }) => {
		const user = await (event.locals.auth as () => Promise<{ name: string } | null>)();
		return `<p>hello ${user?.name ?? 'guest'}</p>`;
	};

	it('two visitors: Alice’s signed-in page never reaches Bob', async () => {
		const runtime = install({ store: new MemoryStore() });
		const alice = { cookie: 'session=alice', auth: async () => ({ name: 'Alice' }) };
		expect(await visit(runtime, alice, greeting)).toBeUndefined();
		const bob = await visit(runtime, {}, greeting);
		const body = bob ? await bob.text() : '';
		expect(body).not.toContain('Alice');
	});

	it('a request with a cookie or authorization is not stored, even when the render read nothing', async () => {
		const store = new MemoryStore();
		const runtime = install({ store });
		const plain = async () => '<p>same for all</p>';
		await visit(runtime, { cookie: 'consent=yes' }, plain);
		expect(await store.get('/account/')).toBeNull();
	});

	it("a route that sets `config.postrender = 'with-credentials'` is stored from such a request", async () => {
		setPageRouteConfig({ '/account': { postrender: 'with-credentials' } });
		const store = new MemoryStore();
		const runtime = install({ store });
		await visit(runtime, { cookie: 'consent=yes' }, async () => '<p>same for all</p>');
		expect(await store.get('/account/')).not.toBeNull();
	});

	it('the opt-in never stores a render that read the visitor', async () => {
		setPageRouteConfig({ '/account': { postrender: 'with-credentials' } });
		const store = new MemoryStore();
		const runtime = install({ store });
		const alice = { cookie: 'session=alice', auth: async () => ({ name: 'Alice' }) };
		await visit(runtime, alice, greeting);
		expect(await store.get('/account/')).toBeNull();
	});
});

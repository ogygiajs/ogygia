/**
 * A PUBLIC HOLE (`public: 'same-for-every-visitor'` + `sMaxAge`) may be kept by a CDN and served to
 * anyone. The declaration is not trusted: its render sees a logged-out stranger, and one that asks
 * for anything of a visitor is answered `no-store`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { with_request_store } from '@sveltejs/kit/internal/server';
import type { RequestEvent } from '@sveltejs/kit';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/session-cookie', () => ({ session_cookie: 'session' }));

const { FIXED, COOKIE, LOCALS, HEADER, ADDRESS, FETCHES, OWN, SHELL, NOTES, seen } = vi.hoisted(
	() => ({
		// (a devtools build, so a visitor with the devtools cookie is sent `server-timing`)
		...(((globalThis as { __OGYGIA_DEVTOOLS__?: boolean }).__OGYGIA_DEVTOOLS__ = true), {}),
		FIXED: 'abcdef0123d1',
		COOKIE: 'abcdef0123d2',
		LOCALS: 'abcdef0123d3',
		HEADER: 'abcdef0123d4',
		ADDRESS: 'abcdef0123d5',
		FETCHES: 'abcdef0123d6',
		OWN: 'abcdef0123d7',
		SHELL: 'abcdef0123d8',
		NOTES: 'abcdef0123d9',
		seen: { renders: 0, fetched: [] as { credentials?: string; headers: Headers }[] }
	})
);

/** A hole that renders what `read` finds on the request it is rendered with. */
const renders = (read: (event: RequestEvent) => unknown) => async () => {
	const { get_request_event } = await import('ogygia:server');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			seen.renders++;
			const found = read(get_request_event() as RequestEvent);
			$$renderer.push(`<p>${String(found ?? 'nobody')}</p>`);
		}
	};
};

const regions: Record<string, ReturnType<typeof renders>> = {
	[FIXED]: renders(() => 'prices'),
	[COOKIE]: renders((e) => e.cookies.get('who')),
	[LOCALS]: renders((e) => (e.locals as { user?: string }).user),
	[HEADER]: renders((e) => e.request.headers.get('authorization')),
	[ADDRESS]: renders((e) => e.getClientAddress() || null),
	[FETCHES]: renders((e) => {
		void e.fetch('https://api.test/prices');
		return 'prices';
	}),
	[NOTES]: renders((e) => {
		(e.locals as { note?: string }).note = 'prices';
		return (e.locals as { note?: string }).note;
	}),
	[OWN]: renders((e) => {
		void e.fetch('/api/prices');
		return 'prices';
	}),
	// a public shell around a hole of the visitor's own (a cart badge)
	[SHELL]: async () => {
		const { mint_server_region } = await import('../src/server/region-endpoint.ts');
		return {
			default: ($$renderer: { push(s: string): void }) => {
				$$renderer.push(`<a href="${mint_server_region(COOKIE, {}, 60)}"></a>`);
			}
		};
	}
};

vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions }),
	region_url: Object.fromEntries(Object.keys(regions).map((id) => [id, `/${id}.js`])),
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: {},
	route_page_nodes: null
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { batchable } = await import('../src/batches.ts');

const ORIGIN = 'https://app.test';

/** `who`'s request for a hole, logged in every way an app might know them. */
async function ask(
	endpoint: string,
	who: string
): Promise<{ cache: string; html: string; timing: string | null }> {
	const request = new Request(new URL(endpoint, ORIGIN), {
		headers: {
			'sec-fetch-site': 'same-origin',
			cookie: `who=${who}; session=${who}`,
			authorization: `Bearer ${who}`
		}
	});
	const jar: Record<string, string> = { who, session: who, og_devtools: 'on' };
	const event = {
		url: new URL(request.url),
		request,
		getClientAddress: () => '198.51.100.4',
		cookies: { get: (n: string) => jar[n], getAll: () => [] },
		locals: { user: who },
		route: { id: null },
		params: {},
		isDataRequest: false,
		isRemoteRequest: false,
		setHeaders() {},
		platform: undefined,
		fetch: async (_input: string, init?: RequestInit) => {
			seen.fetched.push({ credentials: init?.credentials, headers: new Headers(init?.headers) });
			return new Response('{}');
		}
	};
	return with_request_store({ event, state: {} } as never, async () => {
		const res = await handle()({ event, resolve: async () => new Response('page') } as never);
		return {
			cache: res.headers.get('cache-control') ?? '',
			timing: res.headers.get('server-timing'),
			html: await res.text()
		};
	});
}

/** A hole's address as a page would carry it: `maxAge` 60, `sMaxAge` 300. */
const mint = (id: string, max_age = 60) => mint_server_region(id, {}, max_age, false, 300);

afterEach(() => {
	render_cache_clear();
	seen.renders = 0;
	seen.fetched.length = 0;
	vi.unstubAllEnvs();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('a public hole', () => {
	it('answers that a shared cache may keep it', async () => {
		const a = await ask(mint(FIXED), 'alice');
		expect(a.html).toContain('<p>prices</p>');
		expect(a.cache).toBe('public, max-age=60, s-maxage=300');
	});

	it('with no maxAge is kept by the shared cache only', async () => {
		const a = await ask(mint(FIXED, 0), 'alice');
		expect(a.cache).toBe('public, max-age=0, s-maxage=300');
	});

	it('has one address for every visitor, whatever their session, and never rides a batch', () => {
		const endpoint = mint(FIXED);
		expect(mint(FIXED)).toBe(endpoint);
		expect(batchable(endpoint)).toBe(false);
		expect(batchable(mint_server_region(FIXED, {}))).toBe(true);
	});

	it('cannot be made public, or kept longer, by editing a hole address', async () => {
		const private_hole = mint_server_region(FIXED, {}, 60);
		const edited = private_hole.replace('&sig=', '&smax=300&sig=');
		expect((await ask(edited, 'alice')).cache).toBe('no-store');
		const longer = mint(FIXED).replace('smax=300', 'smax=999999');
		expect((await ask(longer, 'alice')).cache).toBe('no-store');
	});

	it.each([
		['a cookie', COOKIE, 'cookie:who'],
		['locals', LOCALS, 'locals.user'],
		['the authorization header', HEADER, 'header:authorization'],
		['the client address', ADDRESS, 'client-address']
	])(
		'that reads %s gets nothing of the visitor, is cached by nobody, and is said',
		async (_what, id, read) => {
			const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const endpoint = mint(id);
			const a = await ask(endpoint, 'alice');
			expect(a.html).toContain('<p>nobody</p>');
			expect(a.html).not.toContain('alice');
			expect(a.cache).toBe('no-store');
			expect(String(warned.mock.calls.flat())).toContain('public_hole_read_visitor');
			expect(String(warned.mock.calls.flat())).toContain(read);
			const b = await ask(endpoint, 'bob');
			expect(b.cache).toBe('no-store');
			expect(seen.renders).toBe(2);
		}
	);

	it('fetches another server without the app’s fetch, which would add the visitor’s credentials', async () => {
		const sent = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response('{}'));
		vi.stubGlobal('fetch', sent);
		const a = await ask(mint(FETCHES), 'alice');
		// Kit's `event.fetch` runs the app's `handleFetch` with the visitor's own event
		expect(seen.fetched).toHaveLength(0);
		expect(sent).toHaveBeenCalledTimes(1);
		expect(new Headers(sent.mock.calls[0]![1]?.headers).get('cookie')).toBeNull();
		expect(a.cache).toBe('public, max-age=60, s-maxage=300');
	});

	it('that fetches its own app is not cached, and the request is never made', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const a = await ask(mint(OWN), 'alice');
		expect(seen.fetched).toHaveLength(0);
		expect(a.cache).toBe('no-store');
	});

	it('may read back what its own render put in locals', async () => {
		const a = await ask(mint(NOTES), 'alice');
		expect(a.html).toContain('<p>prices</p>');
		expect(a.cache).toBe('public, max-age=60, s-maxage=300');
	});

	it('tells no visitor how long the server took', async () => {
		// a visitor who measures is sent `server-timing`, but never on an answer a CDN keeps
		const own = mint_server_region(FIXED, {});
		// (nobody signed in: this address was minted for no session)
		expect((await ask(own, '')).timing).toContain('og-render');
		expect((await ask(mint(FIXED, 0), 'alice')).timing).toBeNull();
	});

	it('holds a hole of the visitor’s own that answers a signed-in visitor, and that no browser keeps', async () => {
		// (its address is the same after another visitor signs in on this browser, so a `maxAge`
		// answer would be shown to them)
		const shell = await ask(mint(SHELL), 'alice');
		expect(shell.cache).toBe('public, max-age=60, s-maxage=300');
		const child = /href="([^"]+)"/.exec(shell.html)![1]!.replaceAll('&amp;', '&');
		expect(batchable(child)).toBe(true);
		for (const who of ['alice', 'bob']) {
			const a = await ask(child, who);
			expect(a.html).toContain(`<p>${who}</p>`);
			expect(a.cache).toBe('no-store');
		}
	});

	it('is rendered once and kept on the server for its maxAge, for every visitor', async () => {
		const endpoint = mint(FIXED);
		await ask(endpoint, 'alice');
		await ask(endpoint, 'bob');
		expect(seen.renders).toBe(1);
	});

	it('is private again, and kept by the server for nobody, under OGYGIA_PUBLIC_CACHE=off', async () => {
		const endpoint = mint(FIXED);
		vi.stubEnv('OGYGIA_PUBLIC_CACHE', 'off');
		expect((await ask(endpoint, 'alice')).cache).toBe('private, max-age=60');
		await ask(endpoint, 'bob');
		expect(seen.renders).toBe(2);
		expect((await ask(mint(FIXED, 0), 'alice')).cache).toBe('no-store');
	});
});

describe('a hole that is not public', () => {
	it('still renders for its visitor, privately', async () => {
		const endpoint = await with_request_store(
			{
				event: { request: new Request(ORIGIN), cookies: { get: () => 'alice' } },
				state: {}
			} as never,
			async () => mint_server_region(COOKIE, {}, 60)
		);
		const a = await ask(endpoint, 'alice');
		expect(a.html).toContain('<p>alice</p>');
		expect(a.cache).toBe('private, max-age=60');
	});
});

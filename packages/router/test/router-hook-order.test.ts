/**
 * A table on the hook behind ogygia's handle, as the docs set it up:
 * `sequence(ogygia.handle(), …, router.handle)`. Its answer carries every cookie the request set
 * once ogygia's handle ran, an earlier hook's and core's own devtools switch included; a cookie set
 * after the answer left is refused out loud, as Kit refuses one after its response. The event is a
 * stand-in for Kit's, with Kit's cookie calls (a path resolved against the request's, a key per
 * domain, path and name).
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { Handle, RequestEvent } from '@sveltejs/kit';

/** Kit's `sequence()` without its request store: each handle's `resolve` is the next handle. */
function sequence(...handles: Handle[]): Handle {
	return ({ event, resolve }) => {
		const step = (i: number, e: RequestEvent): Response | Promise<Response> =>
			i === handles.length
				? resolve(e)
				: handles[i]({ event: e, resolve: (next) => step(i + 1, next) });
		return step(0, event);
	};
}

const g = globalThis as Record<string, unknown>;
g.__OGYGIA_DEVTOOLS__ = true;
g.__OGYGIA_DEVTOOLS_LAZY__ = true;
const { handle: ogygia } = await import('@ogygia/core/hooks');
const { routes, page, anonymousVisitor } = await import('../src/index.ts');
type Ctx = import('../src/index.ts').Ctx;
afterAll(() => {
	delete g.__OGYGIA_DEVTOOLS__;
	delete g.__OGYGIA_DEVTOOLS_LAZY__;
});

type Opts = { path?: string; domain?: string; maxAge?: number };
type Jar = { name: string; value: string; opts: Opts };

type Fetcher = (input: string | URL | Request) => Promise<Response>;
type HandleFetch = (request: Request, fetch: Fetcher) => Promise<Response>;

/** What other origins answer: a backend an app proxies to, a third party. */
const NETWORK: Readonly<Record<string, string>> = {
	'https://backend.example/sid': 'backend_sid=x; Path=/',
	'https://cross.example/x': 'cross=1; Path=/'
};

/** Kit's `get_set_cookies`: `getSetCookie()`, or the one header split, on a Headers without it. */
const set_cookies_of = (h: Headers): string[] =>
	typeof h.getSetCookie === 'function'
		? h.getSetCookie()
		: (h.get('set-cookie') ?? '').split(/,\s*(?=[^;,=\s]+=)/).filter(Boolean);

function kit_event(
	url: string,
	cookie?: string,
	subs: Record<string, string> = {},
	handle_fetch?: HandleFetch,
	sub_request = false
): RequestEvent {
	const u = new URL(url);
	const sent = new Map<string, string>();
	for (const pair of (cookie ?? '').split(';')) {
		const [name, value] = pair.split('=').map((s) => s.trim());
		if (name) sent.set(name, value?.startsWith('"') ? value.slice(1, -1) : (value ?? ''));
	}
	const jar = new Map<string, Jar>();
	const at = (path: string | undefined) => new URL(path ?? '/', u).pathname;
	const set_internal = (name: string, value: string, opts: Opts) => {
		const path = at(opts.path);
		jar.set(`${opts.domain ?? ''}${path}?${encodeURIComponent(name)}`, {
			name,
			value,
			opts: { ...opts, path }
		});
	};
	const kit_inner: Fetcher = async (input) => {
		const request = input instanceof Request ? input : new Request(new URL(String(input), u));
		const to = new URL(request.url);
		if (to.pathname === '/down') throw new TypeError('fetch failed');
		if (to.origin !== u.origin) {
			const line = NETWORK[to.href];
			return new Response('{}', line ? { headers: { 'set-cookie': line } } : undefined);
		}
		const line = subs[to.pathname];
		const res = await ogygia()({
			event: kit_event(to.href, undefined, {}, undefined, true),
			resolve: () => new Response('{}', line ? { headers: { 'set-cookie': line } } : undefined)
		});
		if (to.pathname === '/legacy')
			Object.defineProperty(res.headers, 'getSetCookie', { value: undefined });
		for (const one of set_cookies_of(res.headers)) {
			const [pair, ...attrs] = one.split(';').map((s) => s.trim());
			const [name, value] = pair.split('=');
			const path = attrs.find((a) => a.startsWith('Path='))?.slice('Path='.length);
			set_internal(name, value, { path: path ?? to.pathname.split('/').slice(0, -1).join('/') });
		}
		return res;
	};
	const kit_fetch: Fetcher = (input) =>
		handle_fetch
			? handle_fetch(
					input instanceof Request ? input : new Request(new URL(String(input), u)),
					kit_inner
				)
			: kit_inner(input);
	const cookies = {
		get(name: string) {
			const c = [...jar.values()].find((j) => j.name === name);
			if (c) return c.opts.maxAge === 0 ? undefined : c.value;
			return sent.get(name);
		},
		getAll() {
			const all = new Map(sent);
			for (const c of jar.values())
				if (c.opts.maxAge === 0) all.delete(c.name);
				else all.set(c.name, c.value);
			return [...all].map(([name, value]) => ({ name, value }));
		},
		set(name: string, value: string, opts: Opts) {
			set_internal(name, value, opts);
		},
		delete(name: string, opts: Opts) {
			cookies.set(name, '', { ...opts, maxAge: 0 });
		},
		serialize: (name: string, value: string, opts: Opts) =>
			`${name}=${value}; Path=${at(opts.path)}${opts.maxAge === undefined ? '' : `; Max-Age=${opts.maxAge}`}`,
		parse: () => []
	};
	return {
		url: u,
		request: new Request(u, cookie ? { headers: { cookie } } : undefined),
		cookies,
		locals: {},
		params: {},
		route: { id: null },
		fetch: kit_fetch,
		setHeaders: () => {},
		getClientAddress: () => '203.0.113.7',
		platform: undefined,
		isDataRequest: false,
		isSubRequest: sub_request,
		isRemoteRequest: false
	} as unknown as RequestEvent;
}

const app = routes({
	'/set': { GET: (c) => (c.cookies?.set('own', '1', { path: '/' }), c.json({ ok: true })) },
	'/x': {
		GET: (c) => {
			c.cookies?.set('a', 'first', { path: '' });
			c.cookies?.set('a', 'last', { path: '/x' });
			return c.json({ ok: true });
		}
	},
	'/doc.html': {
		GET: (c) => (c.cookies?.set('h', '1', { path: '/doc.html' }), c.json({ ok: true }))
	},
	'/sub': {
		GET: async (c) => {
			await c.fetch('/api/login');
			return c.json({ ok: true });
		}
	},
	'/via': {
		GET: async (c) => {
			await c.fetch(c.search.to ?? '/');
			return c.json({ ok: true });
		}
	},
	'/fire': {
		GET: (c) => {
			void c.fetch('/down');
			return c.json({ ok: true });
		}
	}
});
const late_app = routes(
	{
		'/late': page(async function* (c: Ctx) {
			yield '<p>shell</p>';
			await new Promise((r) => setTimeout(r, 5));
			yield `<p>${c.visitor?.vid ? 'known' : 'nobody'}</p>`;
		})
	},
	{ visitor: anonymousVisitor() }
);
const early: Handle = ({ event, resolve }) => {
	event.cookies.set('session', 'refreshed', { path: '/' });
	return resolve(event);
};
const kit = () => new Response('kit', { status: 404 });
const run = (h: Handle, event: RequestEvent) => h({ event, resolve: kit });

describe('a table behind ogygia’s handle, served from the hook', () => {
	it('carries a cookie an earlier hook set after ogygia’s handle ran', async () => {
		const res = await run(sequence(ogygia(), early, app.handle), kit_event('http://x/set'));
		expect(res.headers.getSetCookie()).toEqual(['session=refreshed; Path=/', 'own=1; Path=/']);
	});

	it('carries the cookie ogygia’s devtools switch sets', async () => {
		const res = await run(sequence(ogygia(), app.handle), kit_event('http://x/set?og-devtools=on'));
		const sent = res.headers.getSetCookie();
		expect(sent.some((c) => c.startsWith('og_devtools=on;'))).toBe(true);
		expect(sent).toContain('own=1; Path=/');
	});

	it('says, in dev, that a cookie set before ogygia’s handle ran cannot reach its answer', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			await run(sequence(early, ogygia(), app.handle), kit_event('http://x/set'));
			expect(said.mock.calls.flat().join(' ')).toContain('cookie_set_before_handle');
		} finally {
			said.mockRestore();
		}
	});

	it('reads a request cookie that is not URI-encoded as it came, and still answers', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const res = await run(
				sequence(early, ogygia(), app.handle),
				kit_event('http://x/set', 'raw=%E0%A4%A; session=old')
			);
			expect(res.status).toBe(200);
			const words = said.mock.calls.flat().join(' ');
			expect(words).toContain('session');
			expect(words).not.toContain('raw');
		} finally {
			said.mockRestore();
		}
	});

	it('refuses a cookie set after the answer left, with a code', async () => {
		const event = kit_event('http://x/set');
		await run(sequence(ogygia(), app.handle), event);
		expect(() => event.cookies.set('late', '1', { path: '/' })).toThrow(/cookie_after_answer/);
	});

	it('sends one cookie set twice under paths that resolve to the same one, with its last value', async () => {
		const res = await run(sequence(ogygia(), app.handle), kit_event('http://x/x'));
		expect(res.headers.getSetCookie()).toEqual(['a=last; Path=/x']);
	});

	it('refuses a cookie set after the streamed answer ended, with a code', async () => {
		const event = kit_event('http://x/set');
		const res = await run(sequence(ogygia(), app.handle), event);
		await res.text();
		await new Promise((r) => setTimeout(r, 0));
		expect(() => event.cookies.set('late', '1', { path: '/' })).toThrow(/cookie_after_answer/);
	});

	it('carries a cookie a same-origin sub-request on event.fetch set, once, as Kit copies it', async () => {
		const res = await run(
			sequence(ogygia(), app.handle),
			kit_event('http://x/sub', undefined, { '/api/login': 'sub=v; Path=/' })
		);
		expect(res.headers.getSetCookie()).toEqual(['sub=v; Path=/']);
	});

	it('carries no cookie a handleFetch proxy got from a backend, which Kit never copies', async () => {
		const proxy: HandleFetch = async (request, fetch) => {
			if (new URL(request.url).pathname !== '/api/proxied') return fetch(request);
			const r = await fetch('https://backend.example/sid');
			return new Response(r.body, r);
		};
		const res = await run(
			sequence(ogygia(), app.handle),
			kit_event('http://x/via?to=/api/proxied', undefined, {}, proxy)
		);
		expect(res.headers.getSetCookie()).toEqual([]);
	});

	it('carries a cookie from an outside URL handleFetch routes into the app, as Kit copies it', async () => {
		const inward: HandleFetch = (request, fetch) =>
			request.url.startsWith('https://outside.example/')
				? fetch(new Request('http://x/api/login', request))
				: fetch(request);
		const res = await run(
			sequence(ogygia(), app.handle),
			kit_event(
				'http://x/via?to=https://outside.example/login',
				undefined,
				{ '/api/login': 'sub=v; Path=/' },
				inward
			)
		);
		expect(res.headers.getSetCookie()).toEqual(['sub=v; Path=/']);
	});

	it('carries no cookie a cross-origin fetch answer set, which Kit never copies', async () => {
		const res = await run(
			sequence(ogygia(), app.handle),
			kit_event('http://x/via?to=https://cross.example/x')
		);
		expect(res.headers.getSetCookie()).toEqual([]);
	});

	it('reads a sub-request answer whose Headers has no getSetCookie, as Kit does', async () => {
		const res = await run(
			sequence(ogygia(), app.handle),
			kit_event('http://x/via?to=/legacy', undefined, { '/legacy': 'legacy=1; Path=/' })
		);
		expect(res.status).toBe(200);
		expect(res.headers.getSetCookie()).toEqual(['legacy=1; Path=/']);
	});

	it('a sub-request a handler starts and never awaits fails without an unhandled rejection, as with Kit’s own fetch', async () => {
		const seen: unknown[] = [];
		const note = (e: unknown) => seen.push(e);
		process.on('unhandledRejection', note);
		try {
			await run(sequence(ogygia(), app.handle), kit_event('http://x/fire'));
			await new Promise((r) => setTimeout(r, 20));
			expect(seen).toEqual([]);
		} finally {
			process.off('unhandledRejection', note);
		}
	});

	it('sends a cookie on a path ending in .html for its data file too, as Kit does', async () => {
		const res = await run(sequence(ogygia(), app.handle), kit_event('http://x/doc.html'));
		expect(res.headers.getSetCookie()).toEqual([
			'h=1; Path=/doc.html',
			'h=1; Path=/doc.html__data.json'
		]);
	});

	it('says nothing in dev of a quoted request cookie, which Kit reads unquoted', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			await run(sequence(ogygia(), app.handle), kit_event('http://x/set', 'q="abc"'));
			expect(said.mock.calls.flat().join(' ')).not.toContain('cookie_set_before_handle');
		} finally {
			said.mockRestore();
		}
	});
});

describe('a new visitor first read in a part streamed after the answer', () => {
	const kit_after = (event: RequestEvent) => {
		event.cookies.set = () => {
			throw new Error('Cannot use `cookies.set(...)` after the response has been generated');
		};
	};

	async function late_page(h: Handle, event: RequestEvent) {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const res = await run(h, event);
			kit_after(event);
			const html = await res.text();
			return { html, words: said.mock.calls.flat().join(' ') };
		} finally {
			said.mockRestore();
		}
	}

	it('served from the hook, renders with its id and says in dev the id was not saved', async () => {
		const { html, words } = await late_page(
			sequence(ogygia(), late_app.handle),
			kit_event('http://x/late')
		);
		expect(html).toContain('<p>known</p>');
		expect(html).not.toContain('data-og-late-error');
		expect(words).toContain('visitor_not_saved');
	});

	it('inside resolve (a catch-all), renders with its id and says in dev the id was not saved', async () => {
		const catch_all: Handle = async ({ event }) => (await late_app.fetch(event.request, event))!;
		const { html, words } = await late_page(
			sequence(ogygia(), catch_all),
			kit_event('http://x/late')
		);
		expect(html).toContain('<p>known</p>');
		expect(html).not.toContain('data-og-late-error');
		expect(words).toContain('visitor_not_saved');
	});
});

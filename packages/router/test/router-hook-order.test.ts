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
const { routes } = await import('../src/index.ts');
afterAll(() => {
	delete g.__OGYGIA_DEVTOOLS__;
	delete g.__OGYGIA_DEVTOOLS_LAZY__;
});

type Opts = { path?: string; domain?: string; maxAge?: number };
type Jar = { name: string; value: string; opts: Opts };

function kit_event(url: string, cookie?: string): RequestEvent {
	const u = new URL(url);
	const sent = new Map<string, string>();
	for (const pair of (cookie ?? '').split(';')) {
		const [name, value] = pair.split('=').map((s) => s.trim());
		if (name) sent.set(name, value ?? '');
	}
	const jar = new Map<string, Jar>();
	const at = (path: string | undefined) => new URL(path ?? '/', u).pathname;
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
			const path = at(opts.path);
			jar.set(`${opts.domain ?? ''}${path}?${encodeURIComponent(name)}`, {
				name,
				value,
				opts: { ...opts, path }
			});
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
		fetch,
		setHeaders: () => {},
		getClientAddress: () => '203.0.113.7',
		platform: undefined,
		isDataRequest: false,
		isSubRequest: false,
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
	}
});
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
});

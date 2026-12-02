/**
 * Served from the hook, the router answers outside Kit's `resolve`, which is where Kit adds the
 * cookies a request set. So the router adds them itself, as Kit would; inside `resolve` (a catch-all
 * calling `app.fetch`) it leaves them to Kit. The event here is a stand-in for Kit's, with the same
 * cookie calls.
 */
import { describe, expect, it } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { routes, page, redirect } from '../src/index.ts';

type Jar = { name: string; value: string; opts: { path?: string; maxAge?: number } };

function kit_event(url: string, init?: RequestInit) {
	const jar = new Map<string, Jar>();
	const cookies = {
		get: (name: string) => {
			const c = [...jar.values()].find((j) => j.name === name);
			return c && c.opts.maxAge !== 0 ? c.value : undefined;
		},
		getAll: () => [],
		set(name: string, value: string, opts: Jar['opts'] = {}) {
			jar.set(`${opts.path ?? '/'}?${name}`, { name, value, opts });
		},
		delete(name: string, opts: Jar['opts'] = {}) {
			cookies.set(name, '', { ...opts, maxAge: 0 });
		},
		serialize: (name: string, value: string, opts: Jar['opts'] = {}) =>
			`${name}=${value}; Path=${opts.path ?? '/'}${opts.maxAge === undefined ? '' : `; Max-Age=${opts.maxAge}`}`,
		parse: () => []
	};
	const request = new Request(url, init);
	const event = {
		request,
		url: new URL(url),
		cookies,
		locals: {},
		params: {},
		route: { id: null },
		fetch,
		setHeaders: () => {},
		getClientAddress: () => '127.0.0.1',
		platform: undefined,
		isDataRequest: false,
		isSubRequest: false,
		isRemoteRequest: false
	} as unknown as RequestEvent;
	return { event, jar };
}

const html = { headers: { accept: 'text/html' } };
const Plain = (() => null) as never;
const fell_through = () => new Response('kit', { status: 404 });

describe('served from the hook', () => {
	const app = routes({
		'/set': { GET: (c) => (c.cookies?.set('s', '1', { path: '/' }), c.json({ ok: true })) },
		'/twice': {
			GET: (c) => {
				c.cookies?.set('s', 'first', { path: '/' });
				c.cookies?.set('s', 'last', { path: '/' });
				return c.json({ ok: true });
			}
		},
		'/drop': { GET: (c) => (c.cookies?.delete('s', { path: '/' }), c.json({ ok: true })) },
		'/quiet': { GET: (c) => c.json({ ok: true }) },
		'/away': {
			GET: (c) => {
				c.cookies?.set('s', '1', { path: '/' });
				return Response.redirect('http://x/elsewhere', 302);
			}
		},
		'/login': page(Plain, {
			actions: {
				default: (c) => {
					c.cookies?.set('s', 'in', { path: '/' });
					redirect(303, '/set');
				}
			}
		})
	});

	it('a cookie a handler sets reaches the response', async () => {
		const { event } = kit_event('http://x/set');
		const res = await app.handle({ event, resolve: fell_through });
		expect(res.headers.getSetCookie()).toEqual(['s=1; Path=/']);
	});

	it('a cookie set twice is sent once, with its last value', async () => {
		const { event } = kit_event('http://x/twice');
		const res = await app.handle({ event, resolve: fell_through });
		expect(res.headers.getSetCookie()).toEqual(['s=last; Path=/']);
	});

	it('a deleted cookie is sent expired', async () => {
		const { event } = kit_event('http://x/drop');
		const res = await app.handle({ event, resolve: fell_through });
		expect(res.headers.getSetCookie()).toEqual(['s=; Path=/; Max-Age=0']);
	});

	it('a cookie reaches a response whose headers cannot be changed', async () => {
		const { event } = kit_event('http://x/away');
		const res = await app.handle({ event, resolve: fell_through });
		expect(res.status).toBe(302);
		expect(res.headers.get('location')).toBe('http://x/elsewhere');
		expect(res.headers.getSetCookie()).toEqual(['s=1; Path=/']);
	});

	it('a cookie an action sets reaches its thrown redirect', async () => {
		const { event } = kit_event('http://x/login', {
			method: 'POST',
			body: new FormData(),
			...html
		});
		const res = await app.handle({ event, resolve: fell_through });
		expect(res.status).toBe(303);
		expect(res.headers.getSetCookie()).toEqual(['s=in; Path=/']);
	});

	it('a second answer for the same request carries no cookie again', async () => {
		const { event } = kit_event('http://x/set');
		await app.handle({ event, resolve: fell_through });
		const again = await app.handle({
			event: { ...event, url: new URL('http://x/quiet'), request: new Request('http://x/quiet') },
			resolve: fell_through
		});
		expect(again.headers.getSetCookie()).toEqual([]);
	});

	it('a cookie a second answer for the same request sets is refused, with a code', async () => {
		const { event } = kit_event('http://x/set');
		await app.handle({ event, resolve: fell_through });
		await expect(app.handle({ event, resolve: fell_through })).rejects.toThrow(
			/cookie_after_answer/
		);
	});

	it('a request the table does not answer goes to resolve as it came', async () => {
		const { event } = kit_event('http://x/nope');
		const res = await app.handle({ event, resolve: fell_through });
		expect(await res.text()).toBe('kit');
		expect(res.headers.getSetCookie()).toEqual([]);
	});

	it('inside resolve (a catch-all), cookies are left to Kit, which adds them itself', async () => {
		const { event, jar } = kit_event('http://x/set');
		const res = (await app.fetch(event.request, event))!;
		expect(res.headers.getSetCookie()).toEqual([]);
		expect([...jar.values()].map((j) => j.value)).toEqual(['1']);
	});
});

import { describe, it, expect } from 'vitest';
import { error, redirect, routes } from '../src/index.ts';

const req = (path: string) => new Request(`http://x${path}`);

describe('c.json() and c.text() keep the headers they are given (#1759)', () => {
	const app = routes({
		'/json/headers': {
			GET: (c) => c.json({ ok: true }, { headers: new Headers({ 'x-a': '1' }) })
		},
		'/json/pairs': { GET: (c) => c.json({ ok: true }, { headers: [['x-a', '1']] }) },
		'/json/type': {
			GET: (c) => c.json({ ok: true }, { headers: { 'Content-Type': 'application/vnd.x+json' } })
		},
		'/text/headers': { GET: (c) => c.text('hi', { headers: new Headers({ 'x-a': '1' }) }) },
		'/text/pairs': { GET: (c) => c.text('hi', { headers: [['x-a', '1']] }) },
		'/text/type': { GET: (c) => c.text('<p>', { headers: { 'Content-Type': 'text/html' } }) }
	});

	it('a Headers object reaches the response, with the default content type', async () => {
		for (const [path, type] of [
			['/json/headers', 'application/json'],
			['/text/headers', 'text/plain; charset=utf-8']
		]) {
			const res = (await app.fetch(req(path)))!;
			expect(res.headers.get('x-a')).toBe('1');
			expect(res.headers.get('content-type')).toBe(type);
		}
	});

	it('header pairs reach the response by name, not by index', async () => {
		for (const path of ['/json/pairs', '/text/pairs']) {
			const res = (await app.fetch(req(path)))!;
			expect(res.headers.get('x-a')).toBe('1');
			expect(res.headers.has('0')).toBe(false);
		}
	});

	it("the caller's content type replaces the default, whatever its case", async () => {
		expect((await app.fetch(req('/json/type')))!.headers.get('content-type')).toBe(
			'application/vnd.x+json'
		);
		expect((await app.fetch(req('/text/type')))!.headers.get('content-type')).toBe('text/html');
	});

	it('json keeps its no-store default next to the given headers', async () => {
		const res = (await app.fetch(req('/json/headers')))!;
		expect(res.headers.get('cache-control')).toBe('no-store');
	});
});

describe('c.setHeaders() in a handler (#2293)', () => {
	it('joins every server-timing value set in one request, as Kit does', async () => {
		const app = routes(
			{
				'/timed': {
					GET: (c) => {
						c.setHeaders?.({ 'Server-Timing': 'handler;dur=2' });
						return c.json({ ok: true });
					}
				}
			},
			{ load: (c) => c.setHeaders?.({ 'server-timing': 'guard;dur=1' }) }
		);
		const res = (await app.fetch(req('/timed')))!;
		expect(res.headers.get('server-timing')).toBe('guard;dur=1, handler;dur=2');
	});

	it('sends its server-timing values next to the ones the returned answer already has', async () => {
		const app = routes({
			'/timed': {
				GET: (c) => {
					c.setHeaders({ 'server-timing': 'load;dur=1' });
					return new Response('ok', { headers: { 'server-timing': 'upstream;dur=5' } });
				}
			}
		});
		const res = (await app.fetch(req('/timed')))!;
		expect(res.headers.get('server-timing')).toBe('upstream;dur=5, load;dur=1');
	});

	it('reaches a returned fetch() answer, whose own headers cannot be changed', async () => {
		const upstream = async () => {
			const res = Response.redirect('http://x/elsewhere', 302);
			expect(() => res.headers.set('x-a', '1')).toThrow(TypeError);
			return res;
		};
		const app = routes({
			'/proxied': {
				GET: (c) => {
					c.setHeaders?.({ 'x-a': '1', location: 'http://x/collected' });
					return upstream();
				}
			}
		});
		const res = (await app.fetch(req('/proxied')))!;
		expect(res.status).toBe(302);
		expect(res.headers.get('x-a')).toBe('1');
		expect(res.headers.get('location')).toBe('http://x/elsewhere');
	});

	it('reaches what miss answers: a value, a redirect and an error', async () => {
		const app = routes(
			{ '/': { GET: () => 'home' } },
			{
				base: '/app',
				miss: (c) => {
					c.setHeaders?.({ 'x-a': '1' });
					if (c.search.to) redirect(303, c.search.to);
					if (c.search.gone) error(410, 'gone');
					return { missed: true };
				}
			}
		);
		for (const [path, status] of [
			['/app/nope', 200],
			['/app/nope?to=/app', 303],
			['/app/nope?gone=1', 410]
		] as const) {
			const res = (await app.fetch(req(path)))!;
			expect(res.status).toBe(status);
			expect(res.headers.get('x-a')).toBe('1');
		}
	});
});

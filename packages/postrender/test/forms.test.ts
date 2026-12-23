// The forms a page is kept in besides its document (§17.6), a remote `query` (§17.7), and a route
// table's `config` (§17.6): what each keeps, under which id, and what refuses it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __og_source } from '../../core/src/source.ts';
import { clear_route_config, register_route_config } from '../../core/src/plugin/routes.ts';
import { postrender, type PostrenderTrace, type RemoteQuery } from '../src/postrender.ts';
import { memory } from '../src/backends/memory.ts';
import { app, html_page, type FakeEvent } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const idle = async (n = 5) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	clear_route_config();
});

const store = (o: Parameters<typeof postrender>[0] = {}) =>
	postrender({ backend: memory({ maxBytes: 1 << 20 }), header: true, ...o });
const said = (r: { response: Response }) => r.response.headers.get('x-ogygia-postrender');

/** A remote `query` as Kit leaves it after its init: its id stamped on `__`. */
const query = (id: string | undefined): RemoteQuery =>
	Object.assign((a: never) => a, { __: id === undefined ? {} : { id, type: 'query' } });

/** Kit's answer to a remote call: JSON, stamped `private, no-store` whatever the app does. */
const remote_answer = (body: unknown): Response =>
	new Response(JSON.stringify(body), {
		headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store' }
	});

const PRODUCT = '/_app/remote/abc123/getProduct';

describe('remote queries', () => {
	it('a remote query with a keep policy is served from the store with the same payload, and recomputed for another', async () => {
		const traces: PostrenderTrace[] = [];
		const a = app(
			{
				postrender: store({
					remote: [{ fn: query('abc123/getProduct'), keep: true }],
					observe: (t) => traces.push(t)
				})
			},
			(event) =>
				remote_answer({ type: 'result', result: `${event.url.searchParams.get('payload')}` })
		);
		const first = await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		await idle();
		const again = await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		const other = await a.serve(`${PRODUCT}?payload=BBB`, { kind: 'remote' });
		expect([said(first), said(again), said(other)]).toEqual(['stored', 'hit', 'stored']);
		expect(again.body).toBe(first.body);
		expect(other.body).toContain('BBB');
		expect(a.renders).toBe(2);
		expect(traces[0]!.resource).toEqual({
			kind: 'remote',
			id: 'abc123/getProduct?AAA',
			host: 'app.test'
		});
	});

	it('a remote query that failed with Kit’s 200 error body is never kept', async () => {
		const a = app(
			{ postrender: store({ remote: [{ fn: query('abc123/getProduct'), keep: true }] }) },
			() => remote_answer({ type: 'error', error: { message: 'down' }, status: 500 })
		);
		const first = await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		await idle();
		await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		expect(said(first)).toBe('refused:remote_error');
		expect(a.renders).toBe(2);
	});

	it('a remote query’s Kit no-store stamp does not refuse it', async () => {
		const a = app(
			{ postrender: store({ remote: [{ fn: query('abc123/getProduct'), keep: true }] }) },
			() => remote_answer({ type: 'result', result: '1' })
		);
		const first = await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		expect(said(first)).toBe('stored');
	});

	it('a remote query no policy names is never kept', async () => {
		const a = app(
			{ postrender: store({ remote: [{ fn: query('abc123/getOther'), keep: true }] }) },
			() => remote_answer({ type: 'result', result: '1' })
		);
		await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		await idle();
		const again = await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		expect(said(again)).not.toBe('hit');
		expect(a.renders).toBe(2);
	});

	it('a remote policy whose function has no id yet is said once, and keeps nothing', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const a = app({ postrender: store({ remote: [{ fn: query(undefined), keep: true }] }) }, () =>
			remote_answer({ type: 'result', result: '1' })
		);
		await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		await idle();
		await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		expect(a.renders).toBe(2);
		const unbound = warn.mock.calls.filter((c) =>
			c.some((x) => String(x).includes('postrender_remote_unbound'))
		);
		expect(unbound).toHaveLength(1);
	});

	it('evicting by source purges a remote leaf at origin', async () => {
		const price = __og_source('src/lib/price.ts#price', (sku: string) => `${sku}:10`);
		const s = store({ remote: [{ fn: query('abc123/getProduct'), keep: true }] });
		const a = app({ postrender: s }, () => remote_answer({ type: 'result', result: price('a') }));
		await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		await idle();
		expect(said(await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' }))).toBe('hit');
		await s.evict({ source: price, args: ['a'] });
		const after = await a.serve(`${PRODUCT}?payload=AAA`, { kind: 'remote' });
		expect(said(after)).toBe('stored');
		expect(a.renders).toBe(2);
	});
});

describe('the data form', () => {
	const data = (event: FakeEvent) =>
		new Response(JSON.stringify({ type: 'data', path: event.url.pathname }), {
			headers: { 'content-type': 'application/json' }
		});

	it('a route that keeps its data form answers a data request from the store, one leaf per invalidation', async () => {
		register_route_config('t', (p) =>
			p === '/p' ? { postrender: { forms: ['document', 'data'] } } : undefined
		);
		const traces: PostrenderTrace[] = [];
		const a = app({ postrender: store({ observe: (t) => traces.push(t) }) }, data);
		const first = await a.serve('/p/__data.json?x-sveltekit-invalidated=01', { kind: 'data' });
		await idle();
		const again = await a.serve('/p/__data.json?x-sveltekit-invalidated=01', { kind: 'data' });
		const other = await a.serve('/p/__data.json?x-sveltekit-invalidated=10', { kind: 'data' });
		expect([said(first), said(again), said(other)]).toEqual(['stored', 'hit', 'stored']);
		expect(traces[0]!.resource.id).toBe('/p#data:01');
		expect(a.renders).toBe(2);
	});

	it('a route that keeps only its document never keeps its data form', async () => {
		const a = app({ postrender: store() }, data);
		await a.serve('/p/__data.json?x-sveltekit-invalidated=01', { kind: 'data' });
		await idle();
		const again = await a.serve('/p/__data.json?x-sveltekit-invalidated=01', { kind: 'data' });
		expect(said(again)).not.toBe('hit');
		expect(a.renders).toBe(2);
	});

	it('evicting a path reaches its document and its data form', async () => {
		register_route_config('t', (p) =>
			p === '/p' ? { postrender: { forms: ['document', 'data'] } } : undefined
		);
		const s = store();
		const a = app({ postrender: s }, (event) =>
			event.isDataRequest ? data(event) : html_page('doc')
		);
		await a.serve('/p');
		await a.serve('/p/__data.json?x-sveltekit-invalidated=01', { kind: 'data' });
		await idle();
		await s.evict({ path: '/p' });
		expect(said(await a.serve('/p'))).toBe('stored');
		expect(said(await a.serve('/p/__data.json?x-sveltekit-invalidated=01', { kind: 'data' }))).toBe(
			'stored'
		);
		expect(a.renders).toBe(4);
	});
});

describe('a route table’s config', () => {
	it('a router page with keep stores and one with keep: false is refused, in the same table', async () => {
		// (one table, as `routes()` registers it: each page's merged config by its pattern)
		const config: Record<string, unknown> = {
			'/kept': { postrender: { keep: true } },
			'/never': { postrender: { keep: false } }
		};
		register_route_config('/|/kept,/never', (p) => config[p] as never);
		const a = app({ postrender: store() });
		await a.serve('/kept');
		await a.serve('/never');
		await idle();
		expect(said(await a.serve('/kept'))).toBe('hit');
		expect(said(await a.serve('/never'))).not.toBe('hit');
		expect(a.renders).toBe(3);
	});
});

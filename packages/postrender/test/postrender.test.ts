// The page store through core's real handle (§3–§6, §29.7): lookup, write, grant, freshness,
// evict, and the refusals a request or a render meets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORED_DOCUMENT_META } from '../../core/src/plugin/index.ts';
import { postrender } from '../src/postrender.ts';
import { REGION_POLICY } from '../src/defaults.ts';
import { memory } from '../src/backends/memory.ts';
import { app, html_page } from './harness.ts';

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
});

const store = (o: Parameters<typeof postrender>[0] = {}) =>
	postrender({ backend: memory({ maxBytes: 1 << 20 }), header: true, ...o });

describe('the page store', () => {
	it('keeps a page on its first render and answers the next request from the store', async () => {
		const a = app({ postrender: store() });
		const first = await a.serve('/p');
		await idle();
		const second = await a.serve('/p');
		expect(a.renders).toBe(1);
		expect(first.response.headers.get('x-ogygia-postrender')).toBe('stored');
		expect(second.response.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(second.body).toBe(first.body);
	});

	it('the render that writes a leaf and every copy of it carry the one stored marker', async () => {
		const a = app({ postrender: store() });
		const first = await a.serve('/p');
		await idle();
		const second = await a.serve('/p');
		expect(first.body).toContain(STORED_DOCUMENT_META);
		expect(first.response.headers.get('etag')).toBe(second.response.headers.get('etag'));
	});

	it('a granted page is public for shared caches for what remains of its ttl', async () => {
		const a = app({ postrender: store({ fresh: { ttl: 100 } }) });
		await a.serve('/p');
		await idle();
		vi.setSystemTime(T0 + 40_000);
		const hit = await a.serve('/p');
		expect(hit.response.headers.get('cache-control')).toBe(
			'public, s-maxage=60, stale-if-error=600'
		);
	});

	it('a conditional request whose etag matches is answered 304 from the leaf', async () => {
		const a = app({ postrender: store() });
		const first = await a.serve('/p');
		await idle();
		const etag = first.response.headers.get('etag')!;
		const again = await a.serve('/p', { headers: { 'if-none-match': `W/${etag}` } });
		expect(again.response.status).toBe(304);
		expect(again.body).toBe('');
	});

	it('a request with credentials is served the stored copy but never stores', async () => {
		const a = app({ postrender: store() });
		const signed = await a.serve('/p', { headers: { authorization: 'Bearer x' } });
		await idle();
		expect(signed.response.headers.get('x-ogygia-postrender')).toBe('refused:credentials');
		expect(signed.response.headers.get('cache-control')).toBe('private, no-store');
		await a.serve('/p');
		await idle();
		const hit = await a.serve('/p', { headers: { authorization: 'Bearer x' } });
		expect(hit.response.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(a.renders).toBe(2);
	});

	it('a render that read something per visitor is refused, and naming what it read', async () => {
		const a = app({ postrender: store() }, (event) => {
			// (core's own observed read of a cookie)
			event.request.headers.get('cookie');
			return html_page('mine');
		});
		const res = await a.serve('/p', {
			render: async (event) => {
				const { facts_of } = await import('../../core/src/plugin/facts.ts');
				facts_of(event.request).reads.vary('cookie:theme');
				return html_page('mine');
			}
		});
		expect(res.response.headers.get('x-ogygia-postrender')).toMatch(/^refused:per_visitor_vary/);
		expect(res.response.headers.get('cache-control')).toBe('private, no-store');
	});

	it('an app cache-control of private is the app’s word: nothing is kept', async () => {
		const a = app({ postrender: store() }, () => html_page('x', { 'cache-control': 'private' }));
		const res = await a.serve('/p');
		expect(res.response.headers.get('x-ogygia-postrender')).toBe('refused:app_cache_control');
		await idle();
		await a.serve('/p');
		expect(a.renders).toBe(2);
	});

	it('a page that sets a cookie is never kept', async () => {
		const a = app({ postrender: store() }, () => html_page('x', { 'set-cookie': 'a=1' }));
		const res = await a.serve('/p');
		expect(res.response.headers.get('x-ogygia-postrender')).toBe('refused:set_cookie');
	});

	it('a CSP nonce keeps a page from being kept', async () => {
		const a = app({ postrender: store() }, () =>
			html_page('x', { 'content-security-policy': "script-src 'nonce-abc'" })
		);
		const res = await a.serve('/p');
		expect(res.response.headers.get('x-ogygia-postrender')).toBe('refused:csp_nonce');
	});

	it('a page past its ttl inside swr is served stale and refreshed once', async () => {
		const a = app({ postrender: store({ fresh: { ttl: 10, swr: 30 } }) });
		await a.serve('/p');
		await idle();
		vi.setSystemTime(T0 + 15_000);
		const stale = await a.serve('/p');
		expect(stale.response.headers.get('x-ogygia-postrender')).toBe('stale-swr');
		await idle(20);
		expect(a.renders).toBe(2);
		const fresh = await a.serve('/p');
		expect(fresh.response.headers.get('x-ogygia-postrender')).toBe('hit');
		expect(fresh.body).toContain('render 2');
	});

	it('a page past ttl and swr inside sie is rendered, and served stale only when the render fails', async () => {
		let fail = false;
		const a = app({ postrender: store({ fresh: { ttl: 10, sie: 60 } }) }, () =>
			fail ? new Response('down', { status: 503 }) : html_page('ok')
		);
		await a.serve('/p');
		await idle();
		vi.setSystemTime(T0 + 20_000);
		fail = true;
		const sie = await a.serve('/p');
		expect(sie.response.status).toBe(200);
		expect(sie.response.headers.get('x-ogygia-postrender')).toBe('stale-sie');
		fail = false;
		const ok = await a.serve('/p');
		expect(ok.response.headers.get('x-ogygia-postrender')).toBe('stored');
	});

	it('a render that answers 404 evicts the page, so no outage brings it back stale', async () => {
		let status = 200;
		const a = app({ postrender: store({ fresh: { ttl: 10, sie: 600 } }) }, () =>
			status === 200 ? html_page('ok') : new Response('gone', { status })
		);
		await a.serve('/p');
		await idle();
		vi.setSystemTime(T0 + 20_000);
		status = 404;
		await a.serve('/p');
		await idle();
		status = 503;
		const down = await a.serve('/p');
		expect(down.response.status).toBe(503);
	});

	it('an evict by path drops the page, and the next request renders', async () => {
		const s = store();
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		const out = await s.evict({ path: '/p' });
		expect(out.failed).toEqual([]);
		const next = await a.serve('/p');
		expect(next.response.headers.get('x-ogygia-postrender')).toBe('stored');
		expect(a.renders).toBe(2);
	});

	it('a region whose evict keeps failing is given up once the region policy runs out, said, and reported as failed', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let tries = 0;
		const far = memory({ maxBytes: 1 << 20 });
		const region = {
			...far,
			name: 'far',
			evict: async () => {
				tries++;
				throw new Error('down');
			}
		};
		const s = store({ regions: [region] });
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		vi.useFakeTimers({
			toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
		});
		const out = s.evict({ path: '/p' }, { wait: 'regions' });
		await vi.advanceTimersByTimeAsync(2 * REGION_POLICY.deadline);
		expect((await out).failed).toContainEqual(
			expect.objectContaining({ where: 'region', name: 'far' })
		);
		expect(tries).toBe(REGION_POLICY.attempts);
		expect(warn.mock.calls.flat().join(' ')).toContain('postrender_evict_failed');
	});

	it('a write to a page clears it', async () => {
		const a = app({ postrender: store() });
		await a.serve('/p');
		await idle();
		await a.serve('/p', { method: 'POST' });
		const next = await a.serve('/p');
		expect(next.response.headers.get('x-ogygia-postrender')).toBe('stored');
	});

	it('a lookup the visitor left answers nothing further: no ticket, nothing stored, nothing said (#151)', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const a = app({ postrender: store() });
		const gone = new AbortController();
		gone.abort();
		const left = await a.serve('/p', { signal: gone.signal });
		expect(left.response.headers.has('x-ogygia-postrender')).toBe(false);
		expect(left.facts.grant).toBe(null);
		await idle();
		const next = await a.serve('/p');
		expect(next.response.headers.get('x-ogygia-postrender')).toBe('stored');
		expect(warn).not.toHaveBeenCalled();
	});

	it('a route that keeps nothing is bypassed', async () => {
		const a = app({ postrender: store({ routes: 'opt-in' }) });
		const res = await a.serve('/p');
		expect(res.response.headers.get('x-ogygia-postrender')).toBe('bypass');
	});

	it('a query parameter the app does not list bypasses the store', async () => {
		const a = app({ postrender: store() });
		const res = await a.serve('/p?utm=1');
		expect(res.response.headers.get('x-ogygia-postrender')).toBe('bypass');
	});

	it('edges with no edge proof are refused when the store is made, in every mode', () => {
		expect(() =>
			postrender({
				edges: [{ name: 'x' } as never],
				backend: memory({ maxBytes: 1024 })
			})
		).toThrow(/postrender_edge_origin_open/);
	});

	it('a name that does not fit the edge tag alphabet is refused', () => {
		expect(() => postrender({ name: 'Shop A' })).toThrow(/postrender_name_invalid/);
	});

	it('the trace header is off in production unless asked for', async () => {
		const a = app({ postrender: postrender({ backend: memory({ maxBytes: 1 << 20 }) }) });
		const res = await a.serve('/p');
		expect(res.response.headers.has('x-ogygia-postrender')).toBe(false);
	});

	it('observe hears one trace per answer, after it', async () => {
		const traces: string[] = [];
		const a = app({ postrender: store({ observe: (t) => traces.push(t.outcome) }) });
		await a.serve('/p');
		await idle();
		await a.serve('/p');
		await idle();
		expect(traces).toEqual(['stored', 'hit']);
	});
});

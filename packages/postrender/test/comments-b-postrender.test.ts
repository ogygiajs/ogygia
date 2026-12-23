import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { stream_note } from '../../core/src/internal-server.ts';
import { register_hooks } from '../../core/src/plugin/hooks.ts';
import type { ServerApp } from '../../core/src/plugin/index.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { hole_id, postrender, type Postrender } from '../src/postrender.ts';
import { memory, MEMORY_MAX_VALUE_BYTES } from '../src/backends/memory.ts';
import { mtls } from '../src/mtls.ts';
import { boundKey, edgeKey } from '../src/edge/key.ts';
import type { Bus, EdgeTarget } from '../src/types.ts';
import { app, html_page, type FakeEvent } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const PIN = 'ab'.repeat(32);
const idle = async (n = 8) => {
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
const said = (r: { response: Response }) => r.response.headers.get('x-ogygia-postrender');

const bus: Bus = { publish: async () => {}, subscribe() {} };
const edge = (o: Partial<EdgeTarget> = {}): EdgeTarget =>
	({
		name: 'edge',
		caps: {
			nodes: 'put',
			tags: { header: 'cache-tag', max: 100, maxTagBytes: 1024, maxHeaderBytes: 16_000 },
			purge: { perCall: 100, perSecond: 100, latencyMs: 1 },
			maxFillMs: 1000,
			freshness: 'cache-control',
			stale: { sie: true, swr: 'none' },
			esi: 'none',
			views: 'log',
			prefixPurge: false
		},
		grant: () => ({ 'x-edge-grant': '1' }),
		purge: async () => {},
		...o
	}) as EdgeTarget;
const with_edge = (o: Partial<EdgeTarget> = {}) =>
	store({
		bus,
		edges: [edge(o)],
		edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } })
	});

/** Runs `look` on the app core hands the store, before the store sets up. */
function seen_app(s: Postrender, look: (a: ServerApp<unknown>) => void): Postrender {
	const setup = s.setup!.bind(s);
	s.setup = (a) => {
		look(a);
		return setup(a);
	};
	return s;
}

describe('the page store, as comments once said', () => {
	it('a render that answers 410 evicts the page, as a 404 does', async () => {
		let status = 200;
		const a = app({ postrender: store({ fresh: { ttl: 10, sie: 600 } }) }, () =>
			status === 200 ? html_page('ok') : new Response('gone', { status })
		);
		await a.serve('/p');
		await idle();
		vi.setSystemTime(T0 + 20_000);
		status = 410;
		await a.serve('/p');
		await idle();
		status = 503;
		expect((await a.serve('/p')).response.status).toBe(503);
	});

	it('an edge whose config check has not answered ok gets no grant', async () => {
		const a = app({ postrender: with_edge({ check: () => new Promise(() => {}) }) }, () =>
			html_page('p')
		);
		const first = await a.serve('/p');
		expect(said(first)).toBe('stored:edge_unchecked');
		expect(first.facts.grant).toBe('refused');
	});

	it('a source or tag evict reaches the other stores of the app; a path evict does not', async () => {
		const evicts: unknown[] = [];
		const s = seen_app(store(), (a) => {
			const real = a.stores.evict.bind(a.stores);
			vi.spyOn(a.stores, 'evict').mockImplementation((sel) => {
				evicts.push(sel);
				return real(sel);
			});
		});
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		await s.evict({ path: '/p' });
		expect(evicts).toEqual([]);
		await s.evict({ tags: ['t1'] });
		expect(evicts).toEqual([{ tags: ['t1'] }]);
	});

	it('an inbound invalidation is never announced to the peers; the app’s own evict is', async () => {
		const heard: unknown[] = [];
		const leave = register_hooks({
			invalidated: (tags: string[] | 'all') => {
				heard.push(tags);
			}
		});
		try {
			const s = store();
			const a = app({ postrender: s });
			await a.serve('/p');
			await idle();
			await s.invalidate!(['t1']);
			await idle();
			expect(heard).toEqual([]);
			await s.evict({ tags: ['t1'] });
			await idle();
			expect(heard).toContainEqual(['t1']);
		} finally {
			leave();
		}
	});

	it('a page is fresh no longer than the earliest changesAt of what it read', async () => {
		const owner: VaryOwner = {
			prefix: 'x:',
			recompute: () => 'one',
			changesAt: () => T0 + 5_000
		};
		const granted: (number | undefined)[] = [];
		const a = app(
			{
				postrender: store({
					fresh: { ttl: 100, swr: 0, sie: 0 },
					observe: (t) => granted.push(t.grant?.sMaxage)
				}),
				vary: { owners: [ownerHandle(owner)] }
			},
			(event) => {
				facts_of(event.request).reads.vary('x:v', 'one');
				return html_page('p');
			}
		);
		await a.serve('/p');
		await idle();
		vi.setSystemTime(T0 + 4_000);
		expect(said(await a.serve('/p'))).toBe('hit');
		expect(granted.at(-1)).toBe(1);
		vi.setSystemTime(T0 + 6_000);
		expect(said(await a.serve('/p'))).not.toBe('hit');
	});

	it('the first answer carries the headers a stored copy never replays', async () => {
		const a = app({ postrender: store() }, () => html_page('p', { date: 'Thu, 01 Jan 2026' }));
		const first = await a.serve('/p');
		expect(said(first)).toBe('stored');
		expect(first.response.headers.get('date')).toBe('Thu, 01 Jan 2026');
	});

	it('a hole core seals to the visitor’s session is refused as one visitor’s', async () => {
		const s = store();
		const page = s.page!.bind(s);
		s.page = (ctx) => {
			ctx.facts.private = true;
			return page(ctx);
		};
		const a = app({ postrender: s });
		const res = await a.serve('/__ogygia__?id=r1&props=e30&exp=1&sig=x');
		expect(said(res)).toBe('refused:session_capability');
	});

	it('a render that outlived its ttl keeps nothing, and core says so', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const a = app({ postrender: store({ fresh: { ttl: 10, swr: 30, sie: 60 } }) }, () => {
			vi.setSystemTime(T0 + 11_000);
			return html_page('slow');
		});
		await a.serve('/p');
		await idle();
		expect(warn.mock.calls.flat().join(' ')).toContain('render_outlived_ttl');
	});

	it('a proved edge request is granted the key of origin’s own walk, and an unproved one none', async () => {
		const a = app({ postrender: with_edge() }, () => html_page('p'));
		const key = edgeKey('l', '/p', [], []);
		const proved = await a.serve('/p', { headers: { 'x-cert': PIN, 'og-key': key } });
		expect(proved.response.headers.get('og-key-granted')).toBe(await boundKey(key));
		const unproved = await a.serve('/p', { headers: { 'og-key': key } });
		expect(unproved.response.headers.has('og-key-granted')).toBe(false);
	});

	it('with an edge in front, an answer names the varies its render read in og-vary', async () => {
		const owner: VaryOwner = { prefix: 'x:', recompute: () => 'one' };
		const a = app({ postrender: with_edge(), vary: { owners: [ownerHandle(owner)] } }, (event) => {
			facts_of(event.request).reads.vary('x:v', 'one');
			return html_page('p');
		});
		expect((await a.serve('/p')).response.headers.get('og-vary')).toContain('x:v');
	});

	it('a render that reads its visitor’s locals is refused as per-visitor', async () => {
		const a = app({ postrender: store() }, (event) => {
			event.locals.user = 'someone';
			return html_page(String(event.locals.user));
		});
		expect(said(await a.serve('/p'))).toMatch(/^refused:per_visitor_vary/);
	});

	it('a hole follows the app’s default routes: it has no route of its own', async () => {
		const a = app({ postrender: store({ routes: 'opt-in' }) });
		const res = await a.serve('/__ogygia__?id=r1&props=e30&exp=1&sig=x');
		expect(said(res)).toBe('bypass');
	});

	it('a stale leaf whose varies no owner can rebuild is served stale and not refreshed', async () => {
		const owner: VaryOwner = { prefix: 'x:', recompute: () => 'one' };
		let n = 0;
		const a = app(
			{
				postrender: store({ fresh: { ttl: 10, swr: 30 } }),
				vary: { owners: [ownerHandle(owner)] }
			},
			(event) => {
				facts_of(event.request).reads.vary('x:v', 'one');
				return html_page(`render ${++n}`);
			}
		);
		await a.serve('/p');
		await idle();
		vi.setSystemTime(T0 + 15_000);
		expect(said(await a.serve('/p'))).toBe('stale-swr');
		await idle(20);
		expect(n).toBe(1);
	});

	it('a streamed page past the backend’s value cap is not kept', async () => {
		const codes: (string | null)[] = [];
		const a = app(
			{
				postrender: store({
					backend: memory({ maxBytes: 1 << 26 }),
					observe: (t) => codes.push(t.code)
				})
			},
			(event: FakeEvent) => {
				stream_note(event.request);
				const enc = new TextEncoder();
				const big = 'x'.repeat(MEMORY_MAX_VALUE_BYTES + 1);
				return new Response(
					new ReadableStream<Uint8Array>({
						start(c) {
							c.enqueue(enc.encode('<!doctype html><html><head></head><body>'));
							c.enqueue(enc.encode(`${big}</body></html>`));
							c.close();
						}
					}),
					{ headers: { 'content-type': 'text/html; charset=utf-8' } }
				);
			}
		);
		expect(said(await a.serve('/s'))).toBe('refused:streamed');
		await idle();
		expect(codes).toEqual(['too_large']);
		expect(said(await a.serve('/s'))).toBe('refused:streamed');
	});
});

describe('a hole’s resource id', () => {
	it('is its region id and what its capability signs, never its signature, expiry, key or renewal', () => {
		const a = hole_id(new URLSearchParams('id=r1&props=e30&exp=1&sig=a&k=1&renew=1'));
		const b = hole_id(new URLSearchParams('id=r1&props=e30&exp=2&sig=b&k=2'));
		const other = hole_id(new URLSearchParams('id=r1&props=e31&exp=1&sig=a'));
		expect(a).toBe(b);
		expect(a.startsWith('r1#')).toBe(true);
		expect(other).not.toBe(a);
	});
});

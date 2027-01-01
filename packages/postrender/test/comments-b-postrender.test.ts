import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { stream_note } from '../../core/src/internal-server.ts';
import { register_hooks } from '../../core/src/plugin/hooks.ts';
import type { ServerApp } from '../../core/src/plugin/index.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { version } from '$app/env';
import { set_dev } from '../../core/test/_stubs/app-env.ts';
import { clock } from '@ogygia/machine';
import { MARKER_KEY, written_key } from '../src/deploy.ts';
import {
	hole_id,
	postrender,
	WRITTEN_FLUSH_MS,
	type Postrender,
	type PostrenderTrace
} from '../src/postrender.ts';
import { memory, MEMORY_MAX_VALUE_BYTES } from '../src/backends/memory.ts';
import { tiered } from '../src/backends/tiered.ts';
import { mtls } from '../src/mtls.ts';
import { stitch_html } from '../src/stitch.ts';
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

	it('an unproved request that carries og-key is said, and its trace names its edge key unproven', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const traces: PostrenderTrace[] = [];
		const a = app(
			{
				postrender: store({
					bus,
					edges: [edge()],
					edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } }),
					observe: (t) => void traces.push(t)
				})
			},
			() => html_page('p')
		);
		const unproved = await a.serve('/p', { headers: { 'og-key': edgeKey('l', '/p', [], []) } });
		expect(unproved.response.headers.has('og-key-granted')).toBe(false);
		await idle();
		expect(warn.mock.calls.flat().map(String).join('\n')).toContain('postrender_edge_unproven');
		expect(traces.at(-1)?.edge?.key).toBe('unproven');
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

describe('the page store when something it leans on fails', () => {
	const warnings = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
	const said_codes = (w: ReturnType<typeof warnings>) => w.mock.calls.flat().map(String).join('\n');

	it('edges over a store only this process holds, with no bus, fail at config, naming the fix', () => {
		expect(() =>
			store({
				edges: [edge()],
				edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } })
			})
		).toThrow(/postrender_edges_without_shared_store/);
	});

	it('a store evicted before an app wires it fails, naming postrender_not_wired', async () => {
		await expect(store().evict({ path: '/p' })).rejects.toThrow(/postrender_not_wired/);
	});

	it('an edge whose config check answered not ok, or threw, gets no grant, and the probe says why', async () => {
		for (const check of [
			async () => ({
				ok: false as const,
				code: 'postrender_target_unverified' as const,
				detail: 'no'
			}),
			async () => {
				throw new Error('api down');
			}
		]) {
			const s = with_edge({ check });
			const a = app({ postrender: s }, () => html_page('p'));
			const first = await a.serve('/p');
			expect(said(first)).toBe('stored:edge_unchecked');
			const report = await s.probe({
				url: 'https://app.test/p',
				variants: [{}, {}],
				fetch: (async () => new Response(null)) as typeof fetch
			});
			expect(report.checks[0]).toMatchObject({ check: 'config', ok: false });
			expect(report.checks[0]!.detail).toMatch(
				/postrender_target_unverified: no|check_failed: Error: api down/
			);
		}
	});

	it('a bus publish that fails is said, and the evict still lands', async () => {
		const warn = warnings();
		const s = store({
			bus: {
				publish: async () => {
					throw new Error('bus down');
				},
				subscribe() {}
			}
		});
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		expect((await s.evict({ path: '/p' })).failed).toEqual([]);
		await idle();
		expect(said_codes(warn)).toContain('postrender_store_failed');
		expect(said_codes(warn)).toContain('backend bus: publish failed');
		expect(said(await a.serve('/p'))).toBe('stored');
	});

	it('a backend whose evict throws is reported failed, and said', async () => {
		const warn = warnings();
		const b = memory({ maxBytes: 1 << 20 });
		const s = store({
			backend: {
				...b,
				evict: async () => {
					throw new Error('down');
				}
			}
		});
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		const out = await s.evict({ path: '/p' });
		expect(out.failed).toContainEqual(expect.objectContaining({ where: 'origin' }));
		expect(said_codes(warn)).toContain('postrender_evict_failed');
	});

	it('an evict whose backend call fails still purges the edge and tells the bus, since the store may have dropped the pages before the answer was lost (#2985)', async () => {
		const purged: unknown[] = [];
		const published: string[] = [];
		const b = memory({ maxBytes: 1 << 20 });
		const s = store({
			backend: {
				...b,
				evict: async (sel) => {
					await b.evict(sel);
					throw new Error('the reply was lost');
				}
			},
			bus: { publish: async (m: string) => void published.push(m), subscribe() {} },
			edges: [edge({ purge: async (e: unknown) => void purged.push(e) })],
			edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } })
		});
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		const out = await s.evict({ path: '/p' });
		await idle();
		expect(out.failed).toContainEqual(expect.objectContaining({ where: 'origin' }));
		expect([purged.length > 0, published.length > 0]).toEqual([true, true]);
	});

	it('the other stores failing a tag evict are reported failed, and said', async () => {
		const warn = warnings();
		const s = seen_app(store(), (a) => {
			vi.spyOn(a.stores, 'evict').mockImplementation(async () => {
				throw new Error('down');
			});
		});
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		const out = await s.evict({ tags: ['t1'] });
		expect(out.failed).toContainEqual(expect.objectContaining({ where: 'origin', name: 'stores' }));
		expect(said_codes(warn)).toContain('postrender_evict_failed');
	});

	it('an observer that throws is said once, and the page still answers', async () => {
		const warn = warnings();
		const a = app({
			postrender: store({
				observe: () => {
					throw new Error('observer broke');
				}
			})
		});
		expect((await a.serve('/p')).response.status).toBe(200);
		await idle();
		expect((await a.serve('/p')).response.status).toBe(200);
		expect(
			warn.mock.calls.filter((c) => String(c[0]).includes('postrender_observe_failed'))
		).toHaveLength(1);
	});

	it('a render whose response headers cannot change still carries the trace header', async () => {
		const a = app({ postrender: store() }, () => Response.redirect('https://app.test/q', 302));
		const r = await a.serve('/p');
		expect(r.response.status).toBe(302);
		expect(said(r)).not.toBeNull();
	});

	it('a 404 whose evict fails is said, and the 404 still answers', async () => {
		const warn = warnings();
		const b = memory({ maxBytes: 1 << 20 });
		const s = store({
			backend: {
				...b,
				evict: async () => {
					throw new Error('down');
				}
			}
		});
		const a = app({ postrender: s }, () => new Response('gone', { status: 404 }));
		expect((await a.serve('/p')).response.status).toBe(404);
		expect(said_codes(warn)).toContain('postrender_evict_failed');
	});

	it('a deploy check the store cannot answer is said once, and pages still render', async () => {
		const warn = warnings();
		const b = memory({ maxBytes: 1 << 20 });
		const s = store({
			backend: {
				...b,
				meta: {
					...b.meta,
					get: async () => {
						throw new Error('meta down');
					}
				}
			}
		});
		const a = app({ postrender: s });
		expect((await a.serve('/p')).response.status).toBe(200);
		await idle();
		expect(said_codes(warn)).toContain('deploy check failed');
	});

	it('the leaves this build wrote are merged into its list once a minute, and a list that does not parse is said, never thrown', async () => {
		const mono = vi.spyOn(clock, 'mono').mockReturnValue(WRITTEN_FLUSH_MS);
		const warn = warnings();
		const b = memory({ maxBytes: 1 << 20 });
		const a = app({ postrender: store({ backend: b }) });
		await a.serve('/p');
		await idle(20);
		expect(JSON.parse((await b.meta.get(written_key(version)))!)).toMatchObject([{ id: '/p' }]);
		await b.meta.put(written_key(version), 'not json', { ttl: 3600 });
		mono.mockReturnValue(2 * WRITTEN_FLUSH_MS);
		await a.serve('/q');
		await idle(20);
		expect(said_codes(warn)).toContain(`backend ${b.name}: meta failed`);
	});

	it('a previous build whose list of leaves does not parse fails the deploy check, said, and pages still render', async () => {
		const warn = warnings();
		const b = memory({ maxBytes: 1 << 20 });
		await b.meta.put(MARKER_KEY, JSON.stringify({ build: 'b0', previous: null, sources: {} }), {
			ttl: 60
		});
		await b.meta.put(written_key('b0'), 'not json', { ttl: 60 });
		const a = app({ postrender: store({ backend: b }) });
		expect((await a.serve('/p')).response.status).toBe(200);
		await idle(20);
		expect(said_codes(warn)).toContain('deploy check failed');
	});

	it('a private page whose devtools read the store fails is said once, and still renders', async () => {
		const warn = warnings();
		const b = memory({ maxBytes: 1 << 20 });
		const s = store({
			backend: {
				...b,
				keys: () => ({
					[Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error('index down')) })
				})
			}
		});
		const page = s.page!.bind(s);
		s.page = (ctx) => {
			ctx.facts.private = true;
			return page(ctx);
		};
		const a = app({ postrender: s });
		expect((await a.serve('/p')).response.status).toBe(200);
		expect((await a.serve('/p')).response.status).toBe(200);
		expect(warn.mock.calls.filter((c) => String(c).includes('devtools read failed'))).toHaveLength(
			1
		);
	});

	/** A near memory tier before a shared far one, behind a bus whose messages the test sends. */
	const near_and_far = (near_evict?: () => Promise<readonly string[]>) => {
		const far = memory({ maxBytes: 1 << 20 });
		const near = memory({ maxBytes: 1 << 20 });
		const tiers = [
			near_evict === undefined ? near : { ...near, evict: near_evict },
			{ ...far, caps: { ...far.caps, shared: true } }
		];
		let heard: (message: string) => void = () => {};
		const s = store({
			backend: tiered(tiers),
			bus: { publish: async () => {}, subscribe: (on) => void (heard = on) }
		});
		return { s, near, heard: (message: string) => heard(message) };
	};

	it('a bus message no ogygia process wrote is said, and empties the near tier, since what it evicted is unknown', async () => {
		const warn = warnings();
		const { s, near, heard } = near_and_far();
		const a = app({ postrender: s });
		await a.serve('/p');
		await idle();
		expect((await near.size!()).entries).toBeGreaterThan(0);
		expect(() => heard('not json')).not.toThrow();
		await idle();
		expect((await near.size!()).entries).toBe(0);
		expect(said_codes(warn)).toContain('bus message failed');
	});

	it('a near tier that fails an evict the bus asked for is said once', async () => {
		const warn = warnings();
		const { s, heard } = near_and_far(async () => {
			throw new Error('near down');
		});
		app({ postrender: s });
		heard('["/p"]');
		heard('*');
		await idle();
		expect(warn.mock.calls.filter((c) => String(c).includes('evict failed'))).toHaveLength(1);
	});

	it('a route config that is not right fails the request in dev, and in production is said once and keeps nothing', async () => {
		const warn = warnings();
		const s = store();
		const page = s.page!.bind(s);
		s.page = (ctx) => {
			ctx.routeConfig = () => ({ kept: true });
			return page(ctx);
		};
		const a = app({ postrender: s });
		expect(said(await a.serve('/p'))).not.toBe('stored');
		expect(said(await a.serve('/p'))).not.toBe('hit');
		expect(
			warn.mock.calls.filter((c) => String(c).includes('postrender_route_config_invalid'))
		).toHaveLength(1);
		set_dev(true);
		try {
			const failed = await a.serve('/p').then(
				(r) => `${r.response.status} ${r.body}`,
				(e: unknown) => String(e)
			);
			expect(failed).toMatch(/unknown key `kept`/);
		} finally {
			set_dev(false);
		}
	});

	it('a warm whose render fails skips that path, naming why', async () => {
		const s = store();
		const a = app({ postrender: s }, (event) => {
			if (event.url.pathname === '/broken') throw new Error('render broke');
			return html_page('ok');
		});
		await a.serve('/p');
		const out = await s.warm({ from: ['/broken'], host: 'app.test' });
		expect(out.rendered).toBe(0);
		expect(out.skipped).toEqual([
			{ path: '/broken', why: expect.stringContaining('render broke') }
		]);
	});
});

describe('a stitched page', () => {
	it('a hole whose render throws keeps its block as stored, so its fallback ships', async () => {
		const hole = '<ogygia-region stitch="serve" endpoint="/__og/r?id=a">fallback</ogygia-region>';
		const html = `<main>${hole}</main>`;
		expect(
			await stitch_html(html, async () => {
				throw new Error('render broke');
			})
		).toBe(html);
		expect(await stitch_html(html, async () => '<b>fresh</b>')).toContain('<b>fresh</b>');
	});
});

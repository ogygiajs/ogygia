// SIMULATION of a page view's kept facts (src/server/render-page.ts, #2371): a page render that
// mints page-reading holes keeps its facts once its response is made; the holes of that page, from
// the same visitor and from another, race it in any order, and their lookups answer late:
// - a hole of the same visitor that starts after the page's response, with no write before it,
//   looks nothing up;
// - a hole never renders another visitor's facts, whatever the order;
// - a hole that starts after a write from its browser never renders facts the page read before
//   that write ended (a write: a POST that may change what the server holds);
// - every hole settles, seeded or looked up.
import { beforeAll, describe, it, vi } from 'vitest';
import * as devalue from 'devalue';
import { fc, simulate, type Sim } from '@ogygia/config/sim';
import { with_request_store } from '@sveltejs/kit/internal/server';
import { server_rules_hold } from './_server.ts';

vi.mock('ogygia:server/sign', () => import('../../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));

const { FIRST, SECOND } = vi.hoisted(() => ({ FIRST: 'abcdef0125c1', SECOND: 'abcdef0125c2' }));

const reads_who = async () => {
	const { kit_render_context } = await import('../../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const request = kit_render_context().get('__request__') as {
				page: { data: { who?: string } };
			};
			$$renderer.push(`<p>${request.page.data.who ?? 'nobody'}</p>`);
		}
	};
};

vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: { [FIRST]: reads_who, [SECOND]: reads_who } }),
	region_url: { [FIRST]: '/first.js', [SECOND]: '/second.js' },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: { [FIRST]: true, [SECOND]: true },
	route_page_nodes: { '/landing': { nodes: [true], universal: false } }
}));

const { handle } = await import('../../src/hooks.ts');
const { mint_server_region } = await import('../../src/server/region-endpoint.ts');
const { record_page } = await import('../../src/page-seed-registry.ts');
const { kit_page_version } = await import('../../src/server/kit-context.ts');
const { render_cache_clear } = await import('../../src/server/render-cache.ts');
const { reset_page_lookups } = await import('../../src/server/render-page.ts');
const { FACTS_KEPT_MS } = await import('../../src/server/kept-facts.ts');

const ORIGIN = 'https://app.test';
const PAGE = `${ORIGIN}/landing`;

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

type Who = 'alice' | 'bob';

function serve(
	request: Request,
	lookup: (cookie: string | null) => Promise<Response>,
	resolve: () => Promise<Response> = async () => new Response('page')
): Promise<Response> {
	const event = {
		url: new URL(request.url),
		request,
		getClientAddress: () => '198.51.100.4',
		cookies: { get: () => undefined, getAll: () => [] },
		route: { id: '/landing' },
		params: {},
		isDataRequest: false,
		isRemoteRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {},
		fetch: () => lookup(Headers.prototype.get.call(request.headers, 'cookie'))
	};
	return with_request_store({ event, state: {} } as never, async () =>
		handle()({ event, resolve } as never)
	);
}

/** Alice's page view: its render records her page and mints both holes; its response is made
 *  when `ends` settles. */
async function page_view(ends: () => Promise<void> = async () => {}): Promise<string[]> {
	const endpoints: string[] = [];
	await serve(
		new Request(PAGE, { headers: { cookie: 'who=alice' } }),
		async () => new Response('never asked', { status: 500 }),
		async () => {
			record_page(
				{ data: { who: 'alice@page' }, url: { href: PAGE }, params: {}, route: { id: '/landing' } },
				false
			);
			for (const id of [FIRST, SECOND])
				endpoints.push(mint_server_region(id, {}) + kit_page_version(id));
			await ends();
			return new Response('<!doctype html><html><body>page</body></html>', {
				headers: { 'content-type': 'text/html' }
			});
		}
	);
	return endpoints;
}

/** `after_page`: it started after its page view's response, while its facts were kept. `at`: the
 *  order it started in. */
type Hole = {
	who: Who;
	endpoint: number;
	at: number;
	after_page: boolean;
	lookups: number;
	got: string;
};
/** A write's start and end, in the order of the run's events (end: -1 while it runs). */
type Write = { who: Who; at: number; ended: number };

const step = fc.oneof(
	fc.record({
		kind: fc.constant('hole' as const),
		who: fc.constantFrom<Who>('alice', 'alice', 'bob'),
		endpoint: fc.constantFrom(0, 1)
	}),
	fc.record({ kind: fc.constant('write' as const), who: fc.constantFrom<Who>('alice', 'bob') })
);

/** A POST from `who` that changes what the server holds; it ends when `ends` settles. */
function write(who: Who, ends: () => Promise<void>): Promise<Response> {
	return serve(
		new Request(`${ORIGIN}/api/cart`, {
			method: 'POST',
			body: '{}',
			headers: { referer: PAGE, cookie: `who=${who}` }
		}),
		async () => new Response('never asked', { status: 500 }),
		async () => {
			await ends();
			return new Response('{}');
		}
	);
}

const SEEDS: readonly number[] = [314, 2371];

/** Orders the search found where a hole after a write got the page's facts from before it
 *  (before the write ended its browser's kept facts): each replays as its own test. */
const PINNED: readonly { seed: number; path: string }[] = [
	{ seed: 314, path: '4:5:0:1:1:2' },
	{ seed: 2371, path: '38:1:1:1' }
];

/** A minted hole's address but its volatile tail (`&exp=` on: its expiry window, from the wall
 *  clock, and its signature), with its page version. */
function stable(endpoint: string): string {
	const url = new URL(endpoint, ORIGIN);
	return `${endpoint.slice(0, endpoint.indexOf('&exp='))}&pv=${url.searchParams.get('pv')}`;
}

async function race(options: { runs: number; seed: number; path?: string }): Promise<void> {
	const endpoints = await page_view();
	reset_page_lookups();
	await simulate.check(
		[fc.array(step, { minLength: 1, maxLength: 5 })],
		async (sim: Sim, steps) => {
			server_rules_hold(sim);
			reset_page_lookups();
			render_cache_clear();
			let seq = 0;
			let page_at = -1;
			let page_done_at = -1;
			const holes: Hole[] = [];
			const writes: Write[] = [];
			const run: Array<readonly [string, () => unknown]> = [
				[
					'alice views the page',
					() => {
						page_at = seq++;
						return page_view(() => sim.later('the page render ends')).then((minted) => {
							page_done_at = sim.elapsed();
							if (minted.map(stable).join() !== endpoints.map(stable).join())
								sim.broke('a page view mints the same holes', minted.join());
						});
					}
				]
			];
			for (const [i, s] of steps.entries()) {
				if (s.kind === 'write') {
					const w: Write = { who: s.who, at: -1, ended: -1 };
					writes.push(w);
					run.push([
						`write ${i}: ${s.who} posts`,
						() => {
							w.at = seq++;
							return write(s.who, async () => {
								await sim.later(`write ${i} ends`);
								w.ended = seq++;
							});
						}
					]);
					continue;
				}
				const h: Hole = { ...s, at: -1, after_page: false, lookups: 0, got: '' };
				holes.push(h);
				run.push([
					`hole ${i}: ${s.who} asks for hole ${s.endpoint}`,
					() => {
						h.at = seq++;
						h.after_page = page_done_at >= 0 && sim.elapsed() - page_done_at < FACTS_KEPT_MS;
						const request = new Request(new URL(endpoints[s.endpoint], ORIGIN), {
							headers: {
								referer: PAGE,
								'sec-fetch-site': 'same-origin',
								cookie: `who=${s.who}`
							}
						});
						return serve(request, (cookie) => {
							h.lookups++;
							return sim.later(
								`hole ${i}'s lookup answers`,
								() => new Response(kit_data({ who: cookie?.replace('who=', '') ?? 'guest' }))
							);
						})
							.then((res) => res.text())
							.then((text) => (h.got = text));
					}
				]);
			}
			/** A write from alice that started before the hole and had not ended when the page began:
			 *  the page's facts may be from before it. */
			const stale_for = (h: Hole) =>
				writes.find(
					(w) =>
						w.who === 'alice' && w.at >= 0 && w.at < h.at && (w.ended === -1 || w.ended > page_at)
				);
			const wrote_before = (h: Hole) => writes.some((w) => w.at >= 0 && w.at < h.at);
			sim.always('a hole renders its own visitor’s facts, or none (its lookup missed)', () => {
				for (const [i, h] of holes.entries()) {
					if (!h.got) continue;
					const ok = h.who === 'alice' ? /<p>(alice(@page)?|nobody)<\/p>/ : /<p>(bob|nobody)<\/p>/;
					if (!ok.test(h.got)) return `hole ${i} of ${h.who} got ${h.got}`;
				}
				return null;
			});
			sim.always('a hole after a write from its browser never renders facts from before it', () => {
				for (const [i, h] of holes.entries())
					if (h.got.includes('<p>alice@page</p>') && stale_for(h))
						return `hole ${i} started after a write that ended after the page began, and got the page's facts`;
				return null;
			});
			sim.finally(
				'a hole of the same visitor after the page view, no write before it, renders its facts',
				() => {
					for (const [i, h] of holes.entries())
						if (
							h.who === 'alice' &&
							h.after_page &&
							!wrote_before(h) &&
							!h.got.includes('<p>alice@page</p>')
						)
							return `hole ${i} started after the page view and got ${h.got}`;
					return null;
				}
			);
			sim.finally(
				'a hole of the same visitor after the page view, no write before it, looks nothing up',
				() => {
					for (const [i, h] of holes.entries())
						if (h.who === 'alice' && h.after_page && !wrote_before(h) && h.lookups !== 0)
							return `hole ${i} started after the page view and looked its page up ${h.lookups} times`;
					return null;
				}
			);
			sim.finally('another visitor’s hole looks its own page up', () => {
				for (const [i, h] of holes.entries())
					if (h.who === 'bob' && h.lookups !== 1)
						return `hole ${i} of bob looked up ${h.lookups} times`;
				return null;
			});
			await sim.play(run);
			reset_page_lookups();
		},
		options
	);
}

// @why a hole's first render loads its modules for real while a run's clock runs on, past the render deadline (test: test/sim/page-facts-kept.test.ts › pinned: a hole after a write never renders the page's facts from before it (seed 2371))
beforeAll(async () => {
	const [endpoint] = await page_view();
	const request = new Request(new URL(endpoint, ORIGIN), {
		headers: { referer: PAGE, 'sec-fetch-site': 'same-origin', cookie: 'who=bob' }
	});
	await (await serve(request, async () => new Response(kit_data({ who: 'bob' })))).text();
	reset_page_lookups();
	render_cache_clear();
});

describe("a page view's kept facts, raced by its holes and writes", () => {
	for (const seed of SEEDS)
		it(`seed ${seed}: a hole after the page view looks nothing up; none renders another visitor’s facts or facts from before a write; all settle`, () =>
			race({ runs: 300, seed }));
	it("pinned: a hole after a write never renders the page's facts from before it (seed 314)", () =>
		race({ runs: 300, ...PINNED[0] }));
	it("pinned: a hole after a write never renders the page's facts from before it (seed 2371)", () =>
		race({ runs: 300, ...PINNED[1] }));
});

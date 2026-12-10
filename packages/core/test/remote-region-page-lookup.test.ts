/**
 * A REMOTE CALL LOOKS ITS PAGE UP ONLY FOR A REGION THAT READS IT (#2371). A region a remote call
 * renders (`render_region_html`, a held region's `__renderHtml`) reads its page's `page.data` from a
 * lookup of that page: Kit's data request, which runs every server `load` of the page again. The
 * build knows, per region, whether its server tree reads `page.data`. A region it proves reads none
 * renders without the lookup; a region it says reads, or one it knows nothing about, looks up once.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';
import type { Component } from 'svelte';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));

const { READS, PLAIN, UNLISTED } = vi.hoisted(() => ({
	READS: 'abcdef0123d1',
	PLAIN: 'abcdef0123d2',
	UNLISTED: 'abcdef0123d3'
}));

vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: {} }),
	region_url: {},
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: { [READS]: true, [PLAIN]: false },
	route_page_nodes: null
}));

const { set_page_keys, set_reads_page } = await import('./_stubs/server.region-deps.ts');
const { handle } = await import('../src/hooks.ts');
const { render_region_html } = await import('../src/server/render-region-html.ts');
const { region } = await import('../src/region.ts');
const { kit_render_context } = await import('../src/server/kit-context.ts');
const { reset_page_lookups } = await import('../src/server/render-page.ts');
const { cached_render } = await import('../src/server/render-cache.ts');
const { kit_page_ready, kit_page_facts_tail } = await import('../src/server/kit-context.ts');
const { render } = await import('svelte/server');

const ORIGIN = 'https://app.test';
const PAGE = `${ORIGIN}/landing`;

/** A region that renders whom its page's data says the visitor is. */
const who = ((renderer: { push(s: string): void }) => {
	const request = kit_render_context().get('__request__') as {
		page: { data: { who?: string } };
	};
	renderer.push(`<p>${request.page.data.who ?? 'nobody'}</p>`);
}) as unknown as Component<Record<string, unknown>>;

/** A region that renders its page's slug and route id. */
const crumb = ((renderer: { push(s: string): void }) => {
	const request = kit_render_context().get('__request__') as {
		page: { params: { slug?: string }; route: { id: string | null } };
	};
	renderer.push(`<p>${request.page.params.slug ?? 'none'}|${request.page.route.id}</p>`);
}) as unknown as Component<Record<string, unknown>>;

/** A region that renders from its props alone. */
const plain = ((renderer: { push(s: string): void }) => {
	renderer.push('<p>menu</p>');
}) as unknown as Component<Record<string, unknown>>;

/** A request from the landing page at `path`; counts the page lookups it makes. */
function page_request(path: string, remote: boolean) {
	const lookups = { n: 0 };
	const request = new Request(`${ORIGIN}${path}`, {
		headers: { referer: PAGE, 'sec-fetch-site': 'same-origin' }
	});
	const event = {
		url: new URL(request.url),
		request,
		getClientAddress: () => '198.51.100.4',
		cookies: { get: () => undefined, getAll: () => [] },
		route: { id: null },
		params: {},
		isDataRequest: false,
		isRemoteRequest: remote,
		setHeaders() {},
		platform: undefined,
		locals: {},
		fetch: async () => {
			lookups.n++;
			return new Response(
				`${JSON.stringify({
					type: 'data',
					nodes: [{ type: 'data', data: JSON.parse(devalue.stringify({ who: 'alice' })), uses: {} }]
				})}\n`,
				{
					headers: {
						'x-ogygia-page-route': encodeURIComponent(
							JSON.stringify({ id: '/[slug]', params: { slug: 'landing' } })
						)
					}
				}
			);
		}
	};
	return { event, lookups };
}

/** A remote call from the landing page: each `render` runs inside it, as a remote function's body
 *  does. Answers the page lookups it made. */
async function remote_call(
	...renders: ((event: unknown) => Promise<string>)[]
): Promise<{ lookups: number; html: string[] }> {
	const { event, lookups } = page_request('/_app/remote/abc/header', true);
	const html: string[] = [];
	await with_request_store({ event, state: {} } as never, () =>
		handle()({
			event,
			resolve: async () => {
				for (const render of renders) html.push(await render(event));
				return new Response('{}');
			}
		} as never)
	);
	return { lookups: lookups.n, html };
}

/** A hole request (the islands endpoint) from the landing page: `render` runs inside it, as a held
 *  region's render inside a hole does. Answers the page lookups it made. */
async function hole_request(
	render: () => Promise<string>
): Promise<{ lookups: number; html: string }> {
	const { event, lookups } = page_request('/__ogygia__', false);
	const html = await with_request_store({ event, state: {} } as never, render);
	return { lookups: lookups.n, html };
}

afterEach(() => {
	reset_page_lookups();
	set_reads_page(true);
	set_page_keys(null);
});

describe('a region a remote call renders', () => {
	it('whose tree reads no page.data does not look its page up', async () => {
		const out = await remote_call(() => render_region_html(plain, '/plain.js', {}, false, PLAIN));
		expect(out.html[0]).toContain('<p>menu</p>');
		expect(out.lookups).toBe(0);
	});

	it('whose tree reads page.data looks its page up exactly once, for every render of the call', async () => {
		const out = await remote_call(
			() => render_region_html(who, '/who.js', {}, false, READS),
			() => render_region_html(who, '/who.js', {}, true, READS)
		);
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.html[1]).toContain('<p>alice</p>');
		expect(out.lookups).toBe(1);
	});

	it("that reads page.params and page.route gets its page's params and route", async () => {
		const out = await remote_call(() => render_region_html(crumb, '/crumb.js', {}, false, READS));
		expect(out.html[0]).toContain('<p>landing|/[slug]</p>');
		expect(out.lookups).toBe(1);
	});

	it('with no region id looks its page up (unknown reads as reads)', async () => {
		const out = await remote_call(() => render_region_html(who, '/who.js', {}));
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.lookups).toBe(1);
	});

	it('that the build has no answer for looks its page up (unknown reads as reads)', async () => {
		const out = await remote_call(() => render_region_html(who, '/who.js', {}, false, UNLISTED));
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.lookups).toBe(1);
	});

	it('that reads page.data still gets it after one that does not, in the same call, with one lookup', async () => {
		const out = await remote_call(
			() => render_region_html(plain, '/plain.js', {}, false, PLAIN),
			() => render_region_html(who, '/who.js', {}, false, READS)
		);
		expect(out.html[0]).toContain('<p>menu</p>');
		expect(out.html[1]).toContain('<p>alice</p>');
		expect(out.lookups).toBe(1);
	});

	it('that reads no page.data renders after one that does, in the same call, with one lookup', async () => {
		const out = await remote_call(
			() => render_region_html(who, '/who.js', {}, false, READS),
			() => render_region_html(plain, '/plain.js', {}, false, PLAIN)
		);
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.html[1]).toContain('<p>menu</p>');
		expect(out.lookups).toBe(1);
	});

	it('that reads page.data gets it while one that does not renders at the same time, with one lookup', async () => {
		const out = await remote_call(async () =>
			(
				await Promise.all([
					render_region_html(plain, '/plain.js', {}, false, PLAIN),
					render_region_html(who, '/who.js', {}, false, READS),
					render_region_html(plain, '/plain.js', {}, false, PLAIN)
				])
			).join('|')
		);
		expect(out.html[0]).toMatch(/<p>menu<\/p>.*\|.*<p>alice<\/p>.*\|.*<p>menu<\/p>/s);
		expect(out.lookups).toBe(1);
	});
});

/** What a caller's code reads of the page, run inside the region's render. */
const read_who = (): string =>
	(kit_render_context().get('__request__') as { page: { data: { who?: string } } }).page.data.who ??
	'nobody';

/** A region whose own tree reads no page.data: it renders what its `user` prop gives it. */
const calls_prop = ((renderer: { push(s: string): void }, props: Record<string, unknown>) => {
	const user = props.user as (() => string) | { get(): string } | string;
	const text =
		typeof user === 'function' ? user() : typeof user === 'object' ? user.get() : String(user);
	renderer.push(`<p>${text}</p>`);
}) as unknown as Component<Record<string, unknown>>;

class UserSource {
	get(): string {
		return read_who();
	}
}

describe('a region the build proves reads no page.data, given code by the remote call', () => {
	it.each([
		['a callback prop', () => ({ user: () => read_who() })],
		[
			'a getter prop',
			() =>
				Object.defineProperty({}, 'user', {
					enumerable: true,
					get: () => read_who()
				}) as Record<string, unknown>
		],
		['a plain object holding a callback', () => ({ user: { get: () => read_who() } })],
		['an instance whose method reads the page', () => ({ user: new UserSource() })]
	])('%s still looks its page up, so that code reads the real page.data', async (_name, props) => {
		const out = await remote_call(() =>
			render_region_html(calls_prop, '/calls.js', props(), false, PLAIN)
		);
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.lookups).toBe(1);
	});

	it.each([
		[
			'a proxy that lists a key it has no descriptor for',
			() => ({
				user: new Proxy({} as Record<string, unknown>, {
					ownKeys: () => ['get'],
					get: (_t, k) => (k === 'get' ? () => read_who() : undefined)
				})
			})
		],
		[
			'a proxy that lists no keys but answers with code',
			() => ({
				user: new Proxy({} as Record<string, unknown>, {
					ownKeys: () => [],
					get: (_t, k) => (k === 'get' ? () => read_who() : undefined)
				})
			})
		],
		[
			'a proxy over plain data whose trap answers with code',
			() => ({
				user: new Proxy({ get: 'plain' } as Record<string, unknown>, {
					get: (_t, k) => (k === 'get' ? () => read_who() : undefined)
				})
			})
		]
	])('%s renders, and still looks its page up', async (_name, props) => {
		const out = await remote_call(() =>
			render_region_html(calls_prop, '/calls.js', props(), false, PLAIN)
		);
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.lookups).toBe(1);
	});

	it('a revoked proxy in its props does not break the render, and still looks its page up', async () => {
		const { proxy, revoke } = Proxy.revocable({}, {});
		revoke();
		const out = await remote_call(() =>
			render_region_html(plain, '/plain.js', { user: proxy }, false, PLAIN)
		);
		expect(out.html[0]).toContain('<p>menu</p>');
		expect(out.lookups).toBe(1);
	});

	it('given only plain data does not look its page up', async () => {
		const out = await remote_call(() =>
			render_region_html(
				calls_prop,
				'/calls.js',
				{ user: 'bob', tags: ['a', { b: 1 }] },
				false,
				PLAIN
			)
		);
		expect(out.html[0]).toContain('<p>bob</p>');
		expect(out.lookups).toBe(0);
	});
});

describe('a held region a remote call renders, whose own island reads page.data (#2573)', () => {
	const FACTS = '<script type="application/ogygia-page-facts">';

	it('carries the looked-up keys its island reads, so it hydrates against the data it rendered', async () => {
		set_page_keys(['who']);
		const out = await remote_call(() => render_region_html(who, '/who.js', {}, true, READS));
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.html[0]).toContain(`${FACTS}[{"who":1},"alice"]</script>`);
	});

	it('carries none when it never wakes: only its server render read the page', async () => {
		set_page_keys(['who']);
		const out = await remote_call(() => render_region_html(who, '/who.js', {}, false, READS));
		expect(out.html[0]).toContain('<p>alice</p>');
		expect(out.html[0]).not.toContain(FACTS);
	});

	it('carries none when its island reads no page.data', async () => {
		set_reads_page(false);
		const out = await remote_call(() => render_region_html(who, '/who.js', {}, true, READS));
		expect(out.html[0]).not.toContain(FACTS);
	});
});

describe('each answer of one remote call carries only the keys its own islands asked for (#2580)', () => {
	const FACTS = '<script type="application/ogygia-page-facts">';

	it('a held region after one whose island read page.who carries no facts', async () => {
		set_page_keys(['who']);
		const out = await remote_call(
			() => render_region_html(who, '/who.js', {}, true, READS),
			() => render_region_html(plain, '/menu.js', {}, false, PLAIN)
		);
		expect(out.html[0]).toContain(`${FACTS}[{"who":1},"alice"]</script>`);
		expect(out.html[1]).toContain('<p>menu</p>');
		expect(out.html[1]).not.toContain(FACTS);
	});

	it('an inline region after one whose island read page.who carries no facts', async () => {
		set_page_keys(['who']);
		const out = await remote_call(
			() => render_region_html(who, '/who.js', {}, true, READS),
			async () => (await region(plain, {})).html ?? ''
		);
		expect(out.html[0]).toContain(FACTS);
		expect(out.html[1]).toContain('<p>menu</p>');
		expect(out.html[1]).not.toContain(FACTS);
	});
});

describe("each hole answer of one request has one read set of its own: the render cache's (#2580)", () => {
	const FACTS = '<script type="application/ogygia-page-facts">';
	const hole =
		(component: Component<Record<string, unknown>>, module: string, wakes: boolean) => () =>
			cached_render(async () => {
				await kit_page_ready(true);
				const out = await render(component, { props: {} });
				return out.body + kit_page_facts_tail({ module, wakes });
			}, undefined).then((html) => html ?? '');

	it('a hole after one whose island read page.who carries no facts', async () => {
		set_page_keys(['who']);
		const out = await remote_call(hole(who, '/who.js', true), hole(plain, '/menu.js', false));
		expect(out.html[0]).toContain(`${FACTS}[{"who":1},"alice"]</script>`);
		expect(out.html[1]).toContain('<p>menu</p>');
		expect(out.html[1]).not.toContain(FACTS);
	});

	it('two holes rendering at the same time each carry only their own keys', async () => {
		set_page_keys(['who']);
		const out = await remote_call(async () => {
			const [a, b] = await Promise.all([
				hole(who, '/who.js', true)(),
				hole(plain, '/menu.js', false)()
			]);
			return `${a}|${b}`;
		});
		const [a, b] = out.html[0].split('|');
		expect(a).toContain(`${FACTS}[{"who":1},"alice"]</script>`);
		expect(b).toContain('<p>menu</p>');
		expect(b).not.toContain(FACTS);
	});
});

describe('a held region a hole request renders', () => {
	it.each([
		['the build says reads page.data', READS],
		['the build has no answer for', UNLISTED],
		['with no region id', null]
	])('%s never gains a lookup of its own', async (_name, id) => {
		const out = await hole_request(() => render_region_html(who, '/who.js', {}, false, id));
		expect(out.html).toContain('<p>nobody</p>');
		expect(out.lookups).toBe(0);
	});
});

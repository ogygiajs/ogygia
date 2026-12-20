/**
 * A PAGE LOOKUP RUNS ONLY THE LOADS THAT CAN ANSWER IT (#2371). A hole rendered outside its page
 * looks the page up through Kit's own data request, and that request runs the page's server loads.
 * The build knows which `page.data` keys each hole reads and which keys each load can return, so
 * a lookup asks Kit (its `x-sveltekit-invalidated` mask) to run only the loads it needs, and every
 * layout above them. Kit's answer says which route and nodes it ran: an answer that is not the one
 * the mask was made for is looked up whole.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));

const { LOCALE, HEAVY, UNKNOWN, ROUTE, nodes, counts } = vi.hoisted(() => ({
	LOCALE: 'abcdef0124a1',
	HEAVY: 'abcdef0124a2',
	UNKNOWN: 'abcdef0124a3',
	ROUTE: '/shop/[slug]',
	/** The build's answer for each page route's nodes; each test sets it. */
	nodes: {} as Record<
		string,
		{ nodes: readonly (true | readonly string[] | null)[]; universal: boolean }
	>,
	counts: { renders: 0 }
}));

/** A hole that renders one `page.data` key of its page. */
const reads = (key: string) => async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			counts.renders++;
			const request = kit_render_context().get('__request__') as {
				page: { data: Record<string, unknown> };
			};
			$$renderer.push(`<p data-key="${key}">${String(request.page.data[key] ?? 'nothing')}</p>`);
		}
	};
};

vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({
		regions: { [LOCALE]: reads('locale'), [HEAVY]: reads('heavy'), [UNKNOWN]: reads('heavy') }
	}),
	region_url: { [LOCALE]: '/locale.js', [HEAVY]: '/heavy.js', [UNKNOWN]: '/unknown.js' },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: { [LOCALE]: ['locale'], [HEAVY]: ['heavy'], [UNKNOWN]: true },
	route_page_nodes: nodes
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { reset_page_lookups } = await import('../src/server/render-page.ts');
const { install_server_rules, server_rules } = await import('../src/server/rules.ts');
const { payload_holds_code } = await import('../src/server/islands-endpoint.ts');
const { B64Url } = await import('../src/server/payload.ts');
const { MAX_REGION_PROPS_LEN } = await import('../src/server/endpoint.ts');

const ORIGIN = 'https://app.test';
const PAGE = `${ORIGIN}/shop/socks`;

/** One server node of the page as Kit runs it: its load's answer for this visitor (a redirect
 *  thrown is `{ redirect }`), or null for a node with no server module. */
type KitNode = ((headers: Headers) => Record<string, unknown> | { redirect: string }) | null;

/** Kit's side of the page: its nodes for the route, and what each data request ran. */
class Kit {
	readonly ran: number[];
	readonly masks: (string | null)[] = [];
	/** The route Kit says it matched. */
	route = ROUTE;
	readonly #nodes: readonly KitNode[];

	constructor(nodes: readonly KitNode[]) {
		this.#nodes = nodes;
		this.ran = nodes.map(() => 0);
	}

	/** Kit's data request, as `event.fetch` sends it (the visitor's cookie and language go with
	 *  it), answered the way Kit's `render_data` answers: a node the mask leaves out is skipped,
	 *  and so is one past its end. */
	fetch(outer: Request) {
		return async (input: string, init?: RequestInit) => {
			const headers = new Headers(init?.headers);
			for (const name of ['cookie', 'accept-language']) {
				const value = Headers.prototype.get.call(outer.headers, name);
				if (value !== null) headers.set(name, value);
			}
			const mask = new URL(input).searchParams.get('x-sveltekit-invalidated');
			this.masks.push(mask);
			const answers = this.#nodes.map((node, i) => {
				if (mask !== null && mask[i] !== '1') return { type: 'skip' };
				if (node === null) return null;
				this.ran[i]++;
				const data = node(headers);
				if ('redirect' in data) return data;
				return { type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} };
			});
			const redirect = answers.find((a) => a !== null && 'redirect' in a) as
				| { redirect: string }
				| undefined;
			const body = redirect
				? { type: 'redirect', location: redirect.redirect }
				: { type: 'data', nodes: answers };
			return new Response(`${JSON.stringify(body)}\n`, {
				headers: {
					'x-ogygia-page-route': encodeURIComponent(
						JSON.stringify({ id: this.route, params: { slug: 'socks' } })
					)
				}
			});
		};
	}
}

function event_for(request: Request, kit: Kit, route: string | null = null) {
	return {
		url: new URL(request.url),
		request,
		getClientAddress: () => '198.51.100.4',
		cookies: { get: () => undefined, getAll: () => [] },
		route: { id: route },
		params: {},
		isDataRequest: false,
		isRemoteRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {},
		fetch: kit.fetch(request)
	};
}

function serve(request: Request, kit: Kit, route: string | null = null): Promise<string> {
	const event = event_for(request, kit, route);
	return with_request_store({ event, state: {} } as never, async () => {
		const res = await handle()({
			event,
			resolve: async () =>
				new Response('<html><body>page</body></html>', {
					headers: { 'content-type': 'text/html' }
				})
		} as never);
		return res.text();
	});
}

/** The visitor's view of the page itself: Kit matched it to the route. */
const view_page = (kit: Kit, page = PAGE) => serve(new Request(page), kit, ROUTE);

function hole(endpoint: string, kit: Kit, headers: Record<string, string> = {}): Promise<string> {
	const request = new Request(new URL(endpoint, ORIGIN), {
		headers: { referer: PAGE, 'sec-fetch-site': 'same-origin', ...headers }
	});
	return serve(request, kit);
}

function batch(endpoints: string[], kit: Kit): Promise<string> {
	const request = new Request(new URL('/__ogygia__', ORIGIN), {
		method: 'POST',
		body: JSON.stringify(endpoints),
		headers: { referer: PAGE, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }
	});
	return serve(request, kit);
}

const guard: KitNode = (h) => (h.get('cookie') ? {} : { redirect: '/login' });
const layout_locale: KitNode = (h) => ({ locale: h.get('accept-language') ?? 'en' });
const page_heavy: KitNode = () => ({ heavy: 'heavy socks' });

beforeEach(() => {
	for (const route of Object.keys(nodes)) delete nodes[route];
	counts.renders = 0;
});

afterEach(() => {
	render_cache_clear();
	reset_page_lookups();
	vi.restoreAllMocks();
});

describe('a page lookup', () => {
	it('for a hole that reads only a layout key never runs the page load', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		await view_page(kit);
		const html = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(html).toContain('<p data-key="locale">fr</p>');
		expect(kit.masks).toEqual(['110']);
		expect(kit.ran).toEqual([0, 1, 0]);
	});

	it('for a batch whose holes read keys of two nodes brings both, in one data request', async () => {
		nodes[ROUTE] = { nodes: [['locale'], ['heavy'], ['big']], universal: false };
		const kit = new Kit([layout_locale, () => ({ heavy: 'heavy socks' }), () => ({ big: 1 })]);
		await view_page(kit);
		const html = await batch([mint_server_region(LOCALE, {}), mint_server_region(HEAVY, {})], kit);
		expect(html).toContain('<p data-key="locale">en</p>');
		expect(html).toContain('<p data-key="heavy">heavy socks</p>');
		expect(kit.masks).toEqual(['110']);
		expect(kit.ran).toEqual([1, 1, 0]);
	});

	it('for a hole whose keys the build does not know runs every load', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		await view_page(kit);
		const html = await hole(mint_server_region(UNKNOWN, {}), kit);
		expect(html).toContain('<p data-key="heavy">heavy socks</p>');
		expect(kit.masks).toEqual([null]);
	});

	it('of a page whose route is not known yet runs every load, and the next one does not', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		await hole(mint_server_region(LOCALE, {}), kit);
		await hole(mint_server_region(LOCALE, {}), kit);
		expect(kit.masks).toEqual([null, '110']);
		expect(kit.ran).toEqual([0, 2, 1]);
	});

	it('runs every layout above the loads it needs: a guard that redirects still guards', async () => {
		nodes[ROUTE] = { nodes: [[], ['locale'], ['heavy']], universal: false };
		const kit = new Kit([guard, layout_locale, page_heavy]);
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await view_page(kit);
		const out = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(out).toContain('<p data-key="locale">nothing</p>');
		const signed_in = await hole(mint_server_region(LOCALE, {}), kit, {
			'accept-language': 'fr',
			cookie: 'session=1'
		});
		expect(signed_in).toContain('<p data-key="locale">fr</p>');
		expect(kit.masks).toEqual(['110', '110']);
		expect(kit.ran).toEqual([2, 2, 0]);
	});

	it('runs every layout, also one below the layouts its holes read: a guard there still guards', async () => {
		nodes[ROUTE] = { nodes: [['locale'], [], ['heavy']], universal: false };
		const kit = new Kit([layout_locale, guard, page_heavy]);
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await view_page(kit);
		const out = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(out).toContain('<p data-key="locale">nothing</p>');
		expect(kit.masks).toEqual(['110']);
	});

	it('runs every layout even when the build says it returns none of the keys its holes read', async () => {
		nodes[ROUTE] = { nodes: [[], ['heavy']], universal: false };
		const kit = new Kit([layout_locale, page_heavy]);
		await view_page(kit);
		const out = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(out).toContain('<p data-key="locale">fr</p>');
		expect(kit.masks).toEqual(['10']);
	});

	it('skips a page load that returns none of the keys its holes read, even one that redirects (Kit answers the layouts alone to anyone who asks)', async () => {
		nodes[ROUTE] = { nodes: [['locale'], []], universal: false };
		const kit = new Kit([layout_locale, guard]);
		await view_page(kit);
		const out = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(out).toContain('<p data-key="locale">fr</p>');
		expect(kit.masks).toEqual(['10']);
	});

	it('runs the page load when it returns a key its holes read that a layout returns too (the page’s value wins)', async () => {
		nodes[ROUTE] = { nodes: [['locale'], ['locale', 'heavy']], universal: false };
		const kit = new Kit([layout_locale, () => ({ locale: 'page', heavy: 'heavy socks' })]);
		await view_page(kit);
		const out = await hole(mint_server_region(LOCALE, {}), kit);
		expect(out).toContain('<p data-key="locale">page</p>');
		expect(kit.masks).toEqual([null]);
	});

	it('of a page whose Referer carries Kit’s own query keys still asks Kit for only the loads it needs, and leaves the route trusted', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			warned.push(a.map(String).join(' '));
		});
		await view_page(kit);
		const forged = new Request(new URL(mint_server_region(LOCALE, {}), ORIGIN), {
			headers: {
				referer: `${PAGE}?x-sveltekit-invalidated=000&x-sveltekit-trailing-slash=1`,
				'sec-fetch-site': 'same-origin'
			}
		});
		const out = await serve(forged, kit);
		expect(out).toContain('<p data-key="locale">en</p>');
		await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(kit.masks).toEqual(['110', '110']);
		expect(warned.filter((w) => w.includes('outside_page_nodes_differ'))).toEqual([]);
	});

	it('of a path Kit now matches to another route looks it up whole, forgets the path’s route, and leaves the route trusted', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			warned.push(a.map(String).join(' '));
		});
		await view_page(kit);
		kit.route = '/shop/[other]';
		const first = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(first).toContain('<p data-key="locale">fr</p>');
		await hole(mint_server_region(LOCALE, {}), kit);
		expect(kit.masks).toEqual(['110', null, null]);
		kit.route = ROUTE;
		await view_page(kit);
		await hole(mint_server_region(LOCALE, {}), kit);
		expect(kit.masks).toEqual(['110', null, null, '110']);
		expect(warned.filter((w) => w.includes('outside_page_nodes_differ'))).toEqual([]);
	});

	it('of a route Kit matches its path elsewhere a second time (a reroute that reads more than the path) is looked up whole from then on, and said once', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			warned.push(a.map(String).join(' '));
		});
		for (let view = 0; view < 3; view++) {
			kit.route = ROUTE;
			await view_page(kit);
			kit.route = '/shop/[other]';
			const out = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
			expect(out).toContain('<p data-key="locale">fr</p>');
		}
		expect(kit.masks).toEqual(['110', null, '110', null, null]);
		expect(warned.filter((w) => w.includes('outside_page_nodes_differ'))).toHaveLength(1);
	});

	it('of a route Kit runs more nodes for than the build saw is made again whole, and stays whole', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, () => ({ team: 'blue' }), layout_locale, page_heavy]);
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			warned.push(a.map(String).join(' '));
		});
		await view_page(kit);
		const first = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'fr' });
		expect(first).toContain('<p data-key="locale">fr</p>');
		expect(kit.masks).toEqual(['110', null]);
		expect(warned.filter((w) => w.includes('outside_page_nodes_differ'))).toHaveLength(1);
		const second = await hole(mint_server_region(LOCALE, {}), kit, { 'accept-language': 'de' });
		expect(second).toContain('<p data-key="locale">de</p>');
		expect(kit.masks).toEqual(['110', null, null]);
	});
});

describe('a cached hole whose page lookup ran only some loads', () => {
	it('is kept under the facts that lookup brought: never served to a visitor whose facts differ, served to one whose facts are the same', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		let heavy = 0;
		const kit = new Kit([null, layout_locale, () => ({ heavy: `heavy ${++heavy}` })]);
		await view_page(kit);
		const endpoint = mint_server_region(LOCALE, {}, 60);
		const a = await hole(endpoint, kit, { 'accept-language': 'fr' });
		const b = await hole(endpoint, kit, { 'accept-language': 'de' });
		const c = await hole(endpoint, kit, { 'accept-language': 'fr' });
		expect(a).toContain('<p data-key="locale">fr</p>');
		expect(b).toContain('<p data-key="locale">de</p>');
		expect(b).not.toContain('fr');
		expect(c).toContain('<p data-key="locale">fr</p>');
		expect(counts.renders).toBe(2);
		expect(kit.masks).toEqual(['110', '110', '110']);
	});

	it('is not served from a render whose lookup brought other facts (a batch that ran the page load too)', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		await view_page(kit);
		const endpoint = mint_server_region(LOCALE, {}, 60);
		await batch([endpoint, mint_server_region(HEAVY, {})], kit);
		const alone = await hole(endpoint, kit);
		expect(alone).toContain('<p data-key="locale">en</p>');
		expect(counts.renders).toBe(3);
		expect(kit.masks).toEqual([null, '110']);
	});
});

describe('a page lookup that ran only some loads, in a rules build', () => {
	it('that lacks a key no load of the page returns breaks no rule', async () => {
		install_server_rules();
		nodes[ROUTE] = { nodes: [['locale'], []], universal: false };
		const kit = new Kit([layout_locale, () => ({})]);
		const boots = `${ORIGIN}/shop/boots`;
		await view_page(kit, boots);
		await hole(mint_server_region(HEAVY, {}), kit, { referer: boots });
		await new Promise((r) => setTimeout(r, 0));
		expect(
			server_rules
				.broken()
				.filter(
					(b) => b.code === 'rule_page_lookup_key_skipped' && b.detail.includes('/shop/boots')
				)
		).toEqual([]);
	});

	it('that lacks a key its holes read which the whole page has breaks a rule naming the key and the page', async () => {
		install_server_rules();
		nodes[ROUTE] = { nodes: [['locale'], []], universal: false };
		const kit = new Kit([layout_locale, page_heavy]);
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await view_page(kit);
		await hole(mint_server_region(HEAVY, {}), kit);
		expect(kit.masks).toEqual(['10', null]);
		await new Promise((r) => setTimeout(r, 0));
		expect(server_rules.broken()).toContainEqual({
			code: 'rule_page_lookup_key_skipped',
			detail: 'page.data.heavy on /shop/socks'
		});
	});
});

describe('a hole whose props carry code', () => {
	it('reads keys the build does not know: a ref in its props, or a payload too long to be signed', () => {
		const props = (value: unknown) => B64Url.encode(devalue.stringify(value));
		expect(payload_holds_code(props({ n: 1, label: 'OgygiaRef', list: ['OgygiaRef', 2] }))).toBe(
			false
		);
		expect(payload_holds_code(props({ text: '["OgygiaRef",1]' }))).toBe(false);
		expect(payload_holds_code(B64Url.encode('[{"extra":1},["OgygiaRef",2],{}]'))).toBe(true);
		expect(payload_holds_code('a'.repeat(MAX_REGION_PROPS_LEN + 1))).toBe(true);
	});

	it('is not decoded for a hole whose keys the build does not know: its answer cannot change', async () => {
		nodes[ROUTE] = { nodes: [null, ['locale'], ['heavy']], universal: false };
		const kit = new Kit([null, layout_locale, page_heavy]);
		await view_page(kit);
		const decode = vi.spyOn(B64Url, 'decode');
		await hole(mint_server_region(UNKNOWN, {}), kit);
		const decoded = decode.mock.calls.length;
		decode.mockClear();
		await hole(mint_server_region(LOCALE, {}), kit);
		expect(decode.mock.calls.length).toBe(decoded + 1);
	});

	it('reads keys the build does not know when its payload does not decode', () => {
		vi.spyOn(B64Url, 'decode').mockImplementation(() => {
			throw new Error('not base64');
		});
		expect(payload_holds_code('abc')).toBe(true);
	});
});

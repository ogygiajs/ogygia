/**
 * A CACHED HOLE NEVER SERVES ONE VISITOR'S PAGE DATA TO ANOTHER (#2371). A hole that reads
 * `page.data` gets it from a lookup of its page, made with the visitor's own inputs (cookies, the
 * language they ask for, their address). A hole with a `maxAge` keeps its render for the next
 * visitor of the same page, so the render is only ever kept for visitors whose page data is the
 * same, and never when the lookup failed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));

const { FIRST, SECOND, counts } = vi.hoisted(() => ({
	FIRST: 'abcdef0123c1',
	SECOND: 'abcdef0123c2',
	counts: { renders: 0 }
}));

/** A hole that renders whom its page's data says the visitor is. */
const reads_who = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			counts.renders++;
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
	region_reads_page_data: null
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { reset_page_lookups } = await import('../src/server/render-page.ts');

const ORIGIN = 'https://app.test';
const PAGE = `${ORIGIN}/landing`;

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

type Visitor = {
	headers?: Record<string, string>;
	/** The page's server loads, as Kit runs them for this visitor's lookup. */
	page: (headers: Headers) => Response;
};

/** Kit's `event.fetch` for its own data request: the visitor's cookie, authorization and
 *  accept-language go with it. */
function kit_fetch(outer: Request, page: Visitor['page']) {
	return async (_input: string, init?: RequestInit) => {
		const headers = new Headers(init?.headers);
		for (const name of ['cookie', 'authorization', 'accept-language']) {
			const value = Headers.prototype.get.call(outer.headers, name);
			if (value !== null) headers.set(name, value);
		}
		return page(headers);
	};
}

function event_for(request: Request, visitor: Visitor) {
	const url = new URL(request.url);
	return {
		url,
		request,
		getClientAddress: () => '198.51.100.4',
		cookies: { get: () => undefined, getAll: () => [] },
		route: { id: null },
		params: {},
		isDataRequest: false,
		isRemoteRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {},
		fetch: kit_fetch(request, visitor.page)
	};
}

/** The visitor's request, served by ogygia's handle inside Kit's request store. */
function serve(request: Request, visitor: Visitor): Promise<string> {
	const event = event_for(request, visitor);
	return with_request_store({ event, state: {} } as never, async () => {
		const res = await handle()({ event, resolve: async () => new Response('page') } as never);
		return res.text();
	});
}

function hole(endpoint: string, visitor: Visitor): Promise<string> {
	const request = new Request(new URL(endpoint, ORIGIN), {
		headers: { referer: PAGE, 'sec-fetch-site': 'same-origin', ...visitor.headers }
	});
	return serve(request, visitor);
}

function batch(endpoints: string[], visitor: Visitor): Promise<string> {
	const request = new Request(new URL('/__ogygia__', ORIGIN), {
		method: 'POST',
		body: JSON.stringify(endpoints),
		headers: {
			referer: PAGE,
			'content-type': 'application/json',
			'sec-fetch-site': 'same-origin',
			...visitor.headers
		}
	});
	return serve(request, visitor);
}

/** A page whose layout says who the visitor is from their cookie. */
const by_cookie = (headers: Headers) =>
	new Response(kit_data({ who: headers.get('cookie')?.replace('who=', '') ?? 'guest' }));

afterEach(() => {
	render_cache_clear();
	reset_page_lookups();
	vi.restoreAllMocks();
});

describe('a cached hole that reads page.data', () => {
	it('second in a batch is never served to the next visitor (it shares the first hole’s lookup)', async () => {
		const first = mint_server_region(FIRST, {}, 60);
		const second = mint_server_region(SECOND, {}, 60);
		const a = await batch([first, second], { headers: { cookie: 'who=alice' }, page: by_cookie });
		expect(a).toContain('<p>alice</p>');
		expect(a).not.toContain('bob');
		const b = await hole(second, { headers: { cookie: 'who=bob' }, page: by_cookie });
		expect(b).toContain('<p>bob</p>');
		expect(b).not.toContain('alice');
	});

	it('is never served to a visitor without cookies whose page data differs (a layout that sets the locale from accept-language)', async () => {
		const endpoint = mint_server_region(FIRST, {}, 60);
		const by_language = (headers: Headers) =>
			new Response(kit_data({ who: headers.get('accept-language') ?? 'en' }));
		const a = await hole(endpoint, { headers: { 'accept-language': 'fr' }, page: by_language });
		expect(a).toContain('<p>fr</p>');
		const b = await hole(endpoint, { headers: { 'accept-language': 'de' }, page: by_language });
		expect(b).toContain('<p>de</p>');
		expect(b).not.toContain('fr');
	});

	it('is never kept when its page lookup failed: the next visitor gets their own page data', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const endpoint = mint_server_region(FIRST, {}, 60);
		const down = () => new Response('down', { status: 503 });
		const a = await hole(endpoint, { headers: { 'accept-language': 'fr' }, page: down });
		expect(a).toContain('<p>nobody</p>');
		const b = await hole(endpoint, { headers: { cookie: 'who=bob' }, page: by_cookie });
		expect(b).toContain('<p>bob</p>');
	});

	it('is served to the next visitor whose page data is the same', async () => {
		const endpoint = mint_server_region(FIRST, {}, 60);
		let lookups = 0;
		const same = () => {
			lookups++;
			return new Response(kit_data({ who: 'everyone' }));
		};
		counts.renders = 0;
		const a = await hole(endpoint, { headers: { 'accept-language': 'fr' }, page: same });
		const b = await hole(endpoint, { headers: { 'accept-language': 'de' }, page: same });
		expect(a).toContain('<p>everyone</p>');
		expect(b).toContain('<p>everyone</p>');
		expect(counts.renders).toBe(1);
		expect(lookups).toBe(2);
	});
});

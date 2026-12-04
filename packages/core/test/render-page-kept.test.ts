/**
 * A PAGE'S HOLES REUSE THE FACTS ITS RENDER RECORDED (#2371). A page render that mints a hole which
 * reads `page.data` keeps the page's facts for a short while, addressed by who asked (their
 * cookies as the next request carries them, their authorization, their address), the page, and
 * the keyed version its holes carry (`pv`). A hole request from the same browser for that version
 * renders from them and runs none of the page's loads again. Anything else looks its page up as
 * before: another visitor, another page, a version the server never minted for them, a remote call.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));

const { FIRST, SECOND, CACHED, STATIC, counts } = vi.hoisted(() => ({
	counts: { renders: 0 },
	FIRST: 'abcdef0124c1',
	SECOND: 'abcdef0124c2',
	CACHED: 'abcdef0124c3',
	STATIC: 'abcdef0124c4'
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

const reads_nothing = async () => ({
	default: ($$renderer: { push(s: string): void }) => $$renderer.push('<p>static</p>')
});

vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({
		regions: {
			[FIRST]: reads_who,
			[SECOND]: reads_who,
			[CACHED]: reads_who,
			[STATIC]: reads_nothing
		}
	}),
	region_url: {
		[FIRST]: '/first.js',
		[SECOND]: '/second.js',
		[CACHED]: '/cached.js',
		[STATIC]: '/static.js'
	},
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: { [FIRST]: true, [SECOND]: true, [CACHED]: true, [STATIC]: false },
	route_page_nodes: null
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { record_page } = await import('../src/page-seed-registry.ts');
const { kit_page_ready, kit_page_version } = await import('../src/server/kit-context.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { reset_page_lookups } = await import('../src/server/render-page.ts');
const { observe_reads, ReadSet, unwatched_address } = await import('../src/plugin/reads.ts');

const ORIGIN = 'https://app.test';
const PAGE = `${ORIGIN}/landing`;

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

type Visitor = {
	/** cookie, authorization, accept-language, … */
	headers?: Record<string, string>;
	/** the address the rate limiter sees */
	address?: string;
};

/** Every data request Kit was asked for a page lookup, with the cookie it carried. */
let lookups: { cookie: string | null }[] = [];

/** Kit's `event.fetch` for its own data request: the page's loads say who the cookie is. */
function kit_fetch(outer: Request) {
	return async (_input: string, init?: RequestInit) => {
		const cookie = Headers.prototype.get.call(outer.headers, 'cookie');
		lookups.push({ cookie });
		void init;
		return new Response(kit_data({ who: cookie?.replace('who=', '') ?? 'guest' }));
	};
}

function event_for(request: Request, visitor: Visitor, remote = false) {
	const url = new URL(request.url);
	return {
		url,
		request,
		getClientAddress: () => visitor.address ?? '198.51.100.4',
		cookies: { get: () => undefined, getAll: () => [] },
		route: { id: remote ? null : '/landing' },
		params: {},
		isDataRequest: false,
		isRemoteRequest: remote,
		setHeaders() {},
		platform: undefined,
		locals: {},
		fetch: kit_fetch(request)
	};
}

function serve(
	request: Request,
	visitor: Visitor,
	resolve: () => Promise<Response> = async () => new Response('page'),
	remote = false
): Promise<Response> {
	const event = event_for(request, visitor, remote);
	return with_request_store({ event, state: {} } as never, async () =>
		handle()({ event, resolve } as never)
	);
}

/**
 * The visitor's page view: its render records the page (`who` from the visitor's cookie, as the
 * page's own render saw it: `<who>@page`) and mints `holes` (the hole ids, each with its `ttl`).
 * Answers the minted endpoints, `&pv=` included. `set_cookie`: what the page's response sets.
 */
async function page_view(
	visitor: Visitor,
	holes: readonly (readonly [string, number])[] = [
		[FIRST, 0],
		[SECOND, 0]
	],
	set_cookie: string[] = [],
	href = PAGE,
	more: Record<string, unknown> = {}
): Promise<string[]> {
	const request = new Request(href, { headers: { ...visitor.headers } });
	const cookie = request.headers.get('cookie');
	const endpoints: string[] = [];
	await serve(request, visitor, async () => {
		record_page(
			{
				data: { who: `${cookie?.replace('who=', '') ?? 'guest'}@page`, ...more },
				url: { href },
				params: {},
				route: { id: '/landing' }
			},
			false
		);
		for (const [id, ttl] of holes)
			endpoints.push(mint_server_region(id, {}, ttl) + kit_page_version(id));
		const headers = new Headers({ 'content-type': 'text/html' });
		for (const c of set_cookie) headers.append('set-cookie', c);
		return new Response('<!doctype html><html><head></head><body>page</body></html>', {
			headers
		});
	});
	return endpoints;
}

function hole(endpoint: string, visitor: Visitor, referer = PAGE): Promise<string> {
	const request = new Request(new URL(endpoint, ORIGIN), {
		headers: { referer, 'sec-fetch-site': 'same-origin', ...visitor.headers }
	});
	return serve(request, visitor).then((res) => res.text());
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
	return serve(request, visitor).then((res) => res.text());
}

const pv_of = (endpoint: string) => new URL(endpoint, ORIGIN).searchParams.get('pv');

const ALICE: Visitor = { headers: { cookie: 'who=alice' } };

afterEach(() => {
	lookups = [];
	render_cache_clear();
	reset_page_lookups();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("a page's holes reuse the facts its render recorded", () => {
	it('a hole request after its page view looks its page up 0 times', async () => {
		const [first, second] = await page_view(ALICE);
		const a = await hole(first, ALICE);
		const b = await hole(second, ALICE);
		expect(a).toContain('<p>alice@page</p>');
		expect(b).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});

	it("a batch of the page's holes looks its page up 0 times", async () => {
		const endpoints = await page_view(ALICE);
		const out = await batch(endpoints, ALICE);
		expect(out.match(/<p>alice@page<\/p>/g)).toHaveLength(2);
		expect(lookups).toHaveLength(0);
	});

	it('a cached hole (maxAge) reuses them too, and is kept for the same facts', async () => {
		const [cached] = await page_view(ALICE, [[CACHED, 60]]);
		expect(await hole(cached, ALICE)).toContain('<p>alice@page</p>');
		expect(await hole(cached, ALICE)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});

	it('a cached hole from a page view whose data devalue cannot write renders from it, and is never kept', async () => {
		const [named] = await page_view(ALICE, [[CACHED, 60]]);
		counts.renders = 0;
		await hole(named, ALICE);
		await hole(named, ALICE);
		expect(counts.renders).toBe(1);
		render_cache_clear();
		reset_page_lookups();
		const [unnamed] = await page_view(ALICE, [[CACHED, 60]], [], PAGE, { format: () => 'fn' });
		counts.renders = 0;
		expect(await hole(unnamed, ALICE)).toContain('<p>alice@page</p>');
		expect(await hole(unnamed, ALICE)).toContain('<p>alice@page</p>');
		expect(counts.renders).toBe(2);
		expect(lookups).toHaveLength(0);
	});

	it('the cookie the page response sets is the one its holes are matched by', async () => {
		const [first] = await page_view(ALICE, undefined, ['who=alice2; Path=/; HttpOnly']);
		const after = { headers: { cookie: 'who=alice2' } };
		expect(await hole(first, after)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
		expect(await hole(first, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	});

	it('a hole minted after a refresh that changed nothing keeps its address, and still hits', async () => {
		const [first] = await page_view(ALICE);
		const [again] = await page_view(ALICE);
		expect(again).toBe(first);
		expect(await hole(again, ALICE)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});

	it('a hole whose tree reads no page data carries no version and looks nothing up', async () => {
		const [fixed] = await page_view(ALICE, [[STATIC, 0]]);
		expect(pv_of(fixed)).toBeNull();
		expect(await hole(fixed, ALICE)).toContain('<p>static</p>');
		expect(lookups).toHaveLength(0);
	});

	it('the facts are kept a short while: a hole 31 s later looks its page up', async () => {
		vi.useFakeTimers({
			toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
		});
		const [first] = await page_view(ALICE);
		vi.advanceTimersByTime(31_000);
		expect(await hole(first, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	});
});

describe('a hole from another visitor never reuses them', () => {
	const cases: [string, Visitor][] = [
		['other cookies', { headers: { cookie: 'who=bob' } }],
		['no cookies', {}],
		['an authorization header', { headers: { cookie: 'who=alice', authorization: 'Bearer x' } }],
		['another address', { headers: { cookie: 'who=alice' }, address: '203.0.113.9' }],
		['another language', { headers: { cookie: 'who=alice', 'accept-language': 'de' } }]
	];
	for (const [what, other] of cases)
		it(`${what}: a lookup of their own`, async () => {
			const [first] = await page_view(ALICE);
			const out = await hole(first, other);
			expect(out).not.toContain('alice@page');
			expect(lookups).toHaveLength(1);
		});
});

describe('a version the server did not mint for this page never hits', () => {
	it('a forged pv looks its page up', async () => {
		const [first] = await page_view(ALICE);
		const forged = first.replace(/pv=[^&]+/, 'pv=0000000000000000');
		expect(await hole(forged, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	});

	it("another page's pv looks its page up", async () => {
		const [first] = await page_view(ALICE);
		expect(await hole(first, ALICE, `${ORIGIN}/other`)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	});

	it('the pv is a keyed tag of 64 bits, not a hash anyone can compute from the data', async () => {
		const [first] = await page_view(ALICE);
		expect(pv_of(first)).toMatch(/^[0-9a-f]{16}$/);
	});
});

describe('requests that are not a hole never read the kept facts', () => {
	it('a remote call rendering for the page looks it up', async () => {
		await page_view(ALICE);
		const request = new Request(`${ORIGIN}/_app/remote/abc/query`, {
			headers: { referer: PAGE, ...ALICE.headers }
		});
		await serve(
			request,
			ALICE,
			async () => {
				await kit_page_ready(true);
				return new Response('{}');
			},
			true
		);
		expect(lookups).toHaveLength(1);
	});

	it('a remote command (a POST) rendering for the page looks it up', async () => {
		await page_view(ALICE);
		const request = new Request(`${ORIGIN}/_app/remote/abc/command`, {
			method: 'POST',
			body: '{}',
			headers: { referer: PAGE, ...ALICE.headers }
		});
		await serve(
			request,
			ALICE,
			async () => {
				await kit_page_ready(true);
				return new Response('{}');
			},
			true
		);
		expect(lookups).toHaveLength(1);
	});
});

describe('the visitor’s address in the address of kept facts', () => {
	it('is read past the render’s watch: naming the visitor is not a read of the render', () => {
		const event = {
			request: new Request(PAGE),
			cookies: { get: () => undefined, getAll: () => [] },
			locals: {},
			getClientAddress: () => '198.51.100.4'
		};
		const reads = new ReadSet();
		observe_reads(event as never, reads);
		expect(unwatched_address(event as never)).toBe('198.51.100.4');
		expect(reads.perVisitor).toBeNull();
		event.getClientAddress();
		expect(reads.perVisitor).toBe('client-address');
	});

	it('is none when Kit cannot give it', () => {
		const event = {
			getClientAddress: () => {
				throw new Error('no address on this platform');
			}
		};
		expect(unwatched_address(event as never)).toBeNull();
	});
});

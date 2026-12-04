/**
 * A PAGE'S HOLES REUSE THE FACTS ITS RENDER RECORDED (#2371). A page render that mints a hole which
 * reads `page.data` keeps the page's facts for a short while, addressed by who asked (their
 * cookies as the next request carries them, their authorization, their address), the page, and
 * the keyed version its holes carry (`pv`). A hole request from the same browser for that version
 * renders from them and runs none of the page's loads again. Anything else looks its page up as
 * before: another visitor, another page, a version the server never minted for them, a remote call.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rows } from '@ogygia/machine/testing';
import { fc, fuzz } from '@ogygia/config/html-fuzz';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';
import type { Handle } from '@sveltejs/kit';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));

const { FIRST, SECOND, CACHED, STATIC, PROFILE, WRITES, TAGS, DUMP, counts, kit } = vi.hoisted(
	() => ({
		counts: { renders: 0 },
		/** The page's server nodes, when a test names them: Kit's data request answers each (or skips
		 *  the ones its mask leaves out) and names the route. */
		kit: { nodes: null as Record<string, unknown>[] | null },
		FIRST: 'abcdef0124c1',
		SECOND: 'abcdef0124c2',
		CACHED: 'abcdef0124c3',
		STATIC: 'abcdef0124c4',
		PROFILE: 'abcdef0124c5',
		WRITES: 'abcdef0124c6',
		TAGS: 'abcdef0124c7',
		DUMP: 'abcdef0124c8'
	})
);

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

type PageOf<T> = { page: { data: T } };

/** A hole that renders the name in its page's profile (a Map), or `lookup` when there is none. */
const reads_profile = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const { page } = kit_render_context().get('__request__') as PageOf<{
				profile?: Map<string, string>;
			}>;
			const p = page.data.profile;
			$$renderer.push(`<p>name=${p instanceof Map ? p.get('name') : 'lookup'}</p>`);
		}
	};
};

/** A hole that changes what it was given: it adds a tag, renames the visitor, swaps the list. */
const writes_data = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const { page } = kit_render_context().get('__request__') as PageOf<{
				who?: string;
				tags?: string[];
			}>;
			page.data.tags?.push('mallory');
			page.data.who = 'mallory';
			$$renderer.push('<p>wrote</p>');
		}
	};
};

/** A hole that renders the page's tags and who. */
const reads_tags = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const { page } = kit_render_context().get('__request__') as PageOf<{
				who?: string;
				tags?: string[];
			}>;
			$$renderer.push(`<p>${page.data.who}:${(page.data.tags ?? []).join(',')}</p>`);
		}
	};
};

/** A hole that renders its page's whole `page.data`, as devalue writes it. The build says it reads
 *  `who`. */
const dumps_data = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const { page } = kit_render_context().get('__request__') as PageOf<unknown>;
			$$renderer.push(`<p>${devalue.stringify(page.data)}</p>`);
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
			[STATIC]: reads_nothing,
			[PROFILE]: reads_profile,
			[WRITES]: writes_data,
			[TAGS]: reads_tags,
			[DUMP]: dumps_data
		}
	}),
	region_url: {
		[FIRST]: '/first.js',
		[SECOND]: '/second.js',
		[CACHED]: '/cached.js',
		[STATIC]: '/static.js',
		[PROFILE]: '/profile.js',
		[WRITES]: '/writes.js',
		[TAGS]: '/tags.js',
		[DUMP]: '/dump.js'
	},
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: {
		[FIRST]: true,
		[SECOND]: true,
		[CACHED]: true,
		[STATIC]: false,
		[PROFILE]: true,
		[WRITES]: true,
		[TAGS]: true,
		[DUMP]: ['who']
	},
	// `/landing`: a layout whose server load returns `who`, a page whose server load returns `heavy`
	// and the other keys these tests give it; `/lean`: the same, whose page load returns only
	// `heavy`; `/universal`: one whose universal load can change its page.data
	route_page_nodes: {
		'/landing': { nodes: [['who'], ['heavy', 'profile', 'tags', 'when', 'at']], universal: false },
		'/lean': { nodes: [['who'], ['heavy']], universal: false },
		'/universal': { nodes: [['who']], universal: true }
	}
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { record_page } = await import('../src/page-seed-registry.ts');
const { kit_page_ready, kit_page_version } = await import('../src/server/kit-context.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { need_page_keys, prepare_render_page, reset_page_lookups } =
	await import('../src/server/render-page.ts');
const {
	browser_of,
	cookie_jar,
	facts_address,
	facts_version,
	FACTS_KEPT_MS,
	KEPT_FACTS_READ,
	KeptFacts,
	plain_facts,
	revive_dates,
	visitor_of
} = await import('../src/server/kept-facts.ts');
const { devalue_text } = await import('../src/server/devalue-text.ts');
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
		if (kit.nodes) {
			const page = new URL(_input, ORIGIN);
			const mask = page.searchParams.get('x-sveltekit-invalidated');
			const nodes = kit.nodes.map((data, i) =>
				mask?.[i] === '0'
					? { type: 'skip' }
					: { type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }
			);
			const id = page.pathname.replace(/\/__data\.json$/, '');
			return new Response(`${JSON.stringify({ type: 'data', nodes })}\n`, {
				headers: { 'x-ogygia-page-route': encodeURIComponent(JSON.stringify({ id, params: {} })) }
			});
		}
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
		route: {
			id: remote ? null : url.pathname.startsWith('/__ogygia__') ? '/landing' : url.pathname
		},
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
 * `during`: runs after the holes are minted, before the page's response is made.
 */
async function page_view(
	visitor: Visitor,
	holes: readonly (readonly [string, number])[] = [
		[FIRST, 0],
		[SECOND, 0]
	],
	set_cookie: string[] = [],
	href = PAGE,
	more: Record<string, unknown> = {},
	during: () => Promise<unknown> = async () => {}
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
				route: { id: new URL(href).pathname }
			},
			false
		);
		for (const [id, ttl] of holes)
			endpoints.push(mint_server_region(id, {}, ttl) + kit_page_version(id));
		await during();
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
	kit.nodes = null;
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

	it('a cached hole rendered from kept facts is kept, and the next one is served from it', async () => {
		const [named] = await page_view(ALICE, [[CACHED, 60]]);
		counts.renders = 0;
		await hole(named, ALICE);
		await hole(named, ALICE);
		expect(counts.renders).toBe(1);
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

	it('the facts are kept a short while: a hole 6 s later looks its page up', async () => {
		vi.useFakeTimers({
			toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
		});
		const [first] = await page_view(ALICE);
		vi.advanceTimersByTime(6_000);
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

/** A request from the visitor that may change what the server holds. */
function write(
	visitor: Visitor,
	how: 'command' | 'form action' | 'endpoint',
	headers: Record<string, string> = {}
): Promise<Response> {
	const url =
		how === 'command'
			? `${ORIGIN}/_app/remote/abc/command`
			: how === 'form action'
				? `${PAGE}?/save`
				: `${ORIGIN}/api/cart`;
	const request = new Request(url, {
		method: 'POST',
		body: '{}',
		headers: { referer: PAGE, ...visitor.headers, ...headers }
	});
	return serve(request, visitor, async () => new Response('{}'), how === 'command');
}

describe('B1: the address names every personal header and the data as devalue writes it', () => {
	const told_apart_by = async (header: string) => {
		const [first] = await page_view({ headers: { [header]: 'alice' } });
		const out = await hole(first, { headers: { [header]: 'bob' } });
		expect(out).not.toContain('@page');
		expect(lookups).toHaveLength(1);
	};

	it('a visitor told apart from another only by a proxy header looks its own page up', () =>
		told_apart_by('x-auth-request-user'));

	for (const header of ['proxy-authorization', 'x-user-id', 'x-forwarded-for'])
		it(`another visitor told apart only by ${header} looks its own page up`, () =>
			told_apart_by(header));

	for (const header of ['x-auth-request-user', 'proxy-authorization', 'x-user-id'])
		it(`${header}: bob's hole never renders alice's profile (data whose JSON is equal)`, async () => {
			vi.useFakeTimers({
				toFake: [
					'performance',
					'Date',
					'setTimeout',
					'clearTimeout',
					'setInterval',
					'clearInterval'
				]
			});
			const alice: Visitor = { headers: { [header]: 'alice' } };
			const bob: Visitor = { headers: { [header]: 'bob' } };
			const [bob_hole] = await page_view(bob, [[PROFILE, 0]], [], PAGE, {
				profile: new Map([['name', 'bob']])
			});
			vi.advanceTimersByTime(6_000);
			await page_view(alice, [[PROFILE, 0]], [], PAGE, {
				profile: new Map([['name', 'alice']])
			});
			expect(await hole(bob_hole, bob)).not.toContain('name=alice');
		});

	it('data whose JSON is equal but whose devalue text differs carries another pv', async () => {
		const [bob] = await page_view(ALICE, [[PROFILE, 0]], [], PAGE, {
			profile: new Map([['name', 'bob']])
		});
		const [alice] = await page_view(ALICE, [[PROFILE, 0]], [], PAGE, {
			profile: new Map([['name', 'alice']])
		});
		expect(JSON.stringify(new Map([['name', 'bob']]))).toBe(
			JSON.stringify(new Map([['name', 'alice']]))
		);
		expect(pv_of(alice)).not.toBe(pv_of(bob));
	});

	it('a hit renders what devalue carries (a Map) as the page had it', async () => {
		const [first] = await page_view(ALICE, [[PROFILE, 0]], [], PAGE, {
			profile: new Map([['name', 'alice']])
		});
		expect(await hole(first, ALICE)).toContain('<p>name=alice</p>');
		expect(lookups).toHaveLength(0);
	});

	for (const [what, value] of [
		['a function', () => 'fn'],
		['a streamed promise', Promise.resolve('later')]
	] as const)
		it(`a page view whose data holds ${what} (devalue cannot write it) keeps nothing`, async () => {
			const [first, second] = await page_view(ALICE, undefined, [], PAGE, { late: value });
			expect(pv_of(first)).toMatch(/^[0-9a-f]{16}$/);
			expect(await hole(first, ALICE)).toContain('<p>alice</p>');
			expect(await hole(second, ALICE)).toContain('<p>alice</p>');
			expect(lookups).toHaveLength(2);
		});
});

describe('kept facts that cannot be used look the page up', () => {
	it('a page view whose data neither devalue nor JSON can write carries no version', async () => {
		const [first] = await page_view(ALICE, undefined, [], PAGE, {
			late: () => 'fn',
			big: 10n
		});
		expect(pv_of(first)).toBeNull();
		expect(await hole(first, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	});

	it('a kept text the app transport cannot decode looks its page up', async () => {
		class Thing {}
		const version = '0123456789abcdef';
		const request = new Request(`${ORIGIN}/__ogygia__?pv=${version}`, {
			headers: { referer: PAGE, 'sec-fetch-site': 'same-origin', ...ALICE.headers }
		});
		const event = event_for(request, ALICE);
		const visitor = visitor_of(cookie_jar('who=alice'), request.headers, '198.51.100.4');
		KeptFacts.get().keep(facts_address(visitor, new URL(PAGE), version), {
			text: devalue.stringify(
				{ thing: new Thing() },
				{ Thing: (v: unknown) => v instanceof Thing && [1] }
			),
			kind: 'devalue',
			dates: '',
			route: { id: '/landing' },
			params: {},
			browser: browser_of(request.headers, '198.51.100.4'),
			stamp: KeptFacts.get().now()
		});
		need_page_keys(request, null, version);
		const refuses = {
			Thing: {
				encode: () => false,
				decode: () => {
					throw new Error('not a thing');
				}
			}
		};
		await with_request_store({ event, state: {} } as never, () =>
			prepare_render_page(event as never, refuses, true)
		);
		expect(lookups).toHaveLength(1);
	});
});

describe('S1: a write from the visitor ends the facts kept for them', () => {
	const woken_after = async (how: 'command' | 'form action' | 'endpoint') => {
		const [first] = await page_view(ALICE);
		await write(ALICE, how);
		lookups = [];
		expect(await hole(first, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	};

	it('a hole woken after a remote command looks its page up', () => woken_after('command'));

	for (const how of ['form action', 'endpoint'] as const)
		it(`a hole woken after a ${how} (a POST) looks its page up`, () => woken_after(how));

	it('a write that carries more cookies (one scoped to its path) ends them too', async () => {
		const [first] = await page_view(ALICE);
		await write(ALICE, 'endpoint', { cookie: 'who=alice; cart=1' });
		lookups = [];
		expect(await hole(first, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	});

	it('a write while the page renders: the facts it kept are from before it, and are not used', async () => {
		const [first] = await page_view(ALICE, undefined, [], PAGE, {}, () => write(ALICE, 'command'));
		lookups = [];
		expect(await hole(first, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(1);
	});

	it('a write from another browser leaves them', async () => {
		const [first] = await page_view(ALICE);
		await write(
			{ headers: { cookie: 'who=bob', 'user-agent': 'other' }, address: '203.0.113.9' },
			'command'
		);
		lookups = [];
		expect(await hole(first, ALICE)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});

	it("the holes' own batch (a POST that only reads) is not a write", async () => {
		const endpoints = await page_view(ALICE);
		await batch(endpoints, ALICE);
		expect(await hole(endpoints[0], ALICE)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});
});

describe('S2: each hit renders from its own copy of the facts', () => {
	it('a hole that changes page.data never changes what another hole of the page gets', async () => {
		const [writes, reads] = await page_view(
			ALICE,
			[
				[WRITES, 0],
				[TAGS, 0]
			],
			[],
			PAGE,
			{ tags: ['a'] }
		);
		expect(await hole(writes, ALICE)).toContain('<p>wrote</p>');
		expect(await hole(reads, ALICE)).toContain('<p>alice@page:a</p>');
		expect(lookups).toHaveLength(0);
	});

	it('a page that changes its data after it minted its holes never changes what they get', async () => {
		const tags = ['a'];
		const [reads] = await page_view(ALICE, [[TAGS, 0]], [], PAGE, { tags }, async () => {
			tags.push('late');
		});
		expect(await hole(reads, ALICE)).toContain('<p>alice@page:a</p>');
		expect(lookups).toHaveLength(0);
	});
});

describe('N2: a cached hole from kept facts is shared only by byte-equal facts', () => {
	it('two visitors whose kept facts are equal share the render; another visitor gets their own', async () => {
		const [alice] = await page_view({ headers: { 'x-user-id': 'alice' } }, [[CACHED, 60]]);
		const [bob] = await page_view({ headers: { 'x-user-id': 'bob' } }, [[CACHED, 60]]);
		const [carol] = await page_view({ headers: { cookie: 'who=carol' } }, [[CACHED, 60]]);
		counts.renders = 0;
		expect(await hole(alice, { headers: { 'x-user-id': 'alice' } })).toContain('guest@page');
		expect(await hole(bob, { headers: { 'x-user-id': 'bob' } })).toContain('guest@page');
		expect(counts.renders).toBe(1);
		expect(await hole(carol, { headers: { cookie: 'who=carol' } })).toContain('carol@page');
		expect(counts.renders).toBe(2);
		expect(lookups).toHaveLength(0);
	});
});

describe('N3: a request whose page-reading holes do not all carry one pv looks its page up', () => {
	it('a batch mixing a hole with a pv and one without looks the page up', async () => {
		const [first, second] = await page_view(ALICE);
		const bare = second.replace(/&pv=[^&]+/, '');
		expect(pv_of(bare)).toBeNull();
		const out = await batch([first, bare], ALICE);
		expect(out.match(/<p>alice<\/p>/g)).toHaveLength(2);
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

/** The `page.data` a hole was given, as it rendered it. */
const given = (out: string) => out.match(/<p>(.*?)<\/p>/)?.[1];

describe('B1 (r2): a hole renders the same page.data on a hit as on a miss', () => {
	const fake_time = () =>
		vi.useFakeTimers({
			toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
		});

	it('a route with a universal load: hit and miss give the same page.data (its server part)', async () => {
		fake_time();
		kit.nodes = [{ who: 'alice' }];
		// the page render saw what the universal load made of its server data (`tags` added)
		const [dump] = await page_view(ALICE, [[DUMP, 0]], [], `${ORIGIN}/universal`, {
			who: 'alice',
			tags: ['from-universal-load']
		});
		const first = await hole(dump, ALICE, `${ORIGIN}/universal`);
		vi.advanceTimersByTime(6_000);
		const later = await hole(dump, ALICE, `${ORIGIN}/universal`);
		expect(given(first)).toBe(given(later));
		expect(given(later)).toBe(devalue.stringify({ who: 'alice' }));
	});

	it("a hole whose lookup leaves out the page's own load: hit and miss give the same page.data", async () => {
		fake_time();
		kit.nodes = [{ who: 'alice' }, { heavy: 'h' }];
		const [dump] = await page_view(ALICE, [[DUMP, 0]], [], PAGE, { who: 'alice', heavy: 'h' });
		const first = await hole(dump, ALICE);
		expect(lookups).toHaveLength(0);
		vi.advanceTimersByTime(6_000);
		const later = await hole(dump, ALICE);
		expect(lookups).toHaveLength(1);
		expect(given(first)).toBe(given(later));
		expect(given(later)).toBe(devalue.stringify({ who: 'alice' }));
	});

	it("a key the page's render saw that no load's build answer names: the hole looks its page up, as a miss does", async () => {
		kit.nodes = [{ who: 'alice' }, { heavy: 'h', unlisted: 'u' }];
		const [dump] = await page_view(ALICE, [[DUMP, 0]], [], PAGE, {
			who: 'alice',
			heavy: 'h',
			unlisted: 'u'
		});
		const out = await hole(dump, ALICE);
		expect(lookups).toHaveLength(1);
		expect(given(out)).toBe(devalue.stringify({ who: 'alice' }));
	});

	it("a key the page's render saw that no load's build answer names, on a hole that reads every key: the hole looks its page up, as a miss does", async () => {
		kit.nodes = [{ who: 'alice' }, { heavy: 'h' }];
		// a universal load the build did not see added `tags`
		const lean = `${ORIGIN}/lean`;
		const [tags] = await page_view(ALICE, [[TAGS, 0]], [], lean, {
			who: 'alice',
			heavy: 'h',
			tags: ['from-universal-load']
		});
		const out = await hole(tags, ALICE, lean);
		expect(lookups).toHaveLength(1);
		expect(given(out)).toBe('alice:');
	});

	it('a route whose page.data is its server loads: a hit, and the same page.data as a miss', async () => {
		fake_time();
		kit.nodes = [{ who: 'alice' }, { heavy: 'h' }];
		const [first_view] = await page_view(ALICE, [[FIRST, 0]], [], PAGE, {
			who: 'alice',
			heavy: 'h'
		});
		expect(await hole(first_view, ALICE)).toContain('<p>alice</p>');
		expect(lookups).toHaveLength(0);
	});
});

describe('C1 (r2): an identity header a proxy adds tells visitors apart', () => {
	it('sec-fetch-user, which a browser sends on a navigation and not on a fetch, does not tell the page from its holes', async () => {
		const [first] = await page_view({ headers: { cookie: 'who=alice', 'sec-fetch-user': '?1' } });
		expect(await hole(first, ALICE)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});

	for (const header of [
		'x-forwarded-user',
		'x-forwarded-email',
		'remote-user',
		'x-ssl-client-s-dn',
		'x-ms-client-principal-name',
		'x-ms-client-principal-id',
		'x-amzn-oidc-identity',
		'x-amzn-oidc-data',
		'cf-access-jwt-assertion',
		'x-client-cert',
		'x-user-email'
	])
		it(`${header}: another person behind the same proxy gets their own facts`, async () => {
			const [first] = await page_view({ headers: { [header]: 'alice' } });
			const out = await hole(first, { headers: { [header]: 'bob' } });
			expect(out).not.toContain('@page');
			expect(lookups).toHaveLength(1);
		});
});

describe('P1 (r2): a page view pays for the devalue text only where it keeps its facts', () => {
	const data = { who: 'alice', when: new Map([['a', 1]]) };

	it('on a route that keeps facts, the pv is of the devalue text, and a hole hits', async () => {
		const [first] = await page_view(ALICE, [[FIRST, 0]], [], PAGE, data);
		expect(pv_of(first)).toBe(facts_version(devalue_text(data, {}), 'devalue'));
		await hole(first, ALICE);
		expect(lookups).toHaveLength(0);
	});

	it('on a route that keeps facts, data JSON writes whole is written as JSON, and a hole hits with the same data', async () => {
		const plain = { who: 'alice', heavy: { n: [1, 2.5, 'x', null, true], deep: { a: 'b' } } };
		const [first] = await page_view(ALICE, [[DUMP, 0]], [], PAGE, plain);
		expect(pv_of(first)).toBe(facts_version(JSON.stringify(plain), 'plain'));
		const out = await hole(first, ALICE);
		expect(lookups).toHaveLength(0);
		// the hole reads `who`: its lookup would leave out the page's load (`heavy`)
		expect(given(out)).toBe(devalue.stringify({ who: 'alice' }));
	});

	it('on a route a universal load can change, the pv is of the JSON, and nothing is kept', async () => {
		const [first] = await page_view(ALICE, [[FIRST, 0]], [], `${ORIGIN}/universal`, data);
		expect(pv_of(first)).toBe(facts_version(JSON.stringify(data), 'json'));
		await hole(first, ALICE, `${ORIGIN}/universal`);
		expect(lookups).toHaveLength(1);
	});

	it('on a route the build does not know (dev), the pv is of the JSON, and nothing is kept', async () => {
		const [first] = await page_view(ALICE, [[FIRST, 0]], [], `${ORIGIN}/unknown`, data);
		expect(pv_of(first)).toBe(facts_version(JSON.stringify(data), 'json'));
		await hole(first, ALICE, `${ORIGIN}/unknown`);
		expect(lookups).toHaveLength(1);
	});
});

describe('S1 (r2): what kept facts promise today, and where it is decided', () => {
	it('which requests may render from kept facts is one table: a hole or batch whose page-reading holes carry one pv', () => {
		expect(
			[...rows(KEPT_FACTS_READ)].map((r) =>
				'plan' in r ? `${r.input.venue}/${r.input.version}: ${r.plan}` : r
			)
		).toEqual([
			'hole/one: true',
			'hole/none: false',
			'batch/one: true',
			'batch/none: false',
			'remote/one: false',
			'remote/none: false'
		]);
	});

	it('the facts are kept 5 s: the longest a hole can show them after a write this process does not hear of', () => {
		expect(FACTS_KEPT_MS).toBe(5_000);
	});

	it('a server load that reads a header its lookup does not carry: a hit gives what the page render saw', async () => {
		vi.useFakeTimers({
			toFake: ['performance', 'Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
		});
		const firefox: Visitor = { headers: { cookie: 'who=alice', 'user-agent': 'Firefox' } };
		// the page's load read the user-agent, which Kit's lookup does not send
		const [first] = await page_view(firefox, [[FIRST, 0]], [], PAGE, { who: 'alice in Firefox' });
		const hit = await hole(first, firefox);
		vi.advanceTimersByTime(FACTS_KEPT_MS + 1);
		const miss = await hole(first, firefox);
		expect([given(hit), given(miss)]).toEqual(['alice in Firefox', 'alice']);
	});

	it('a write an earlier handle answers before ogygia’s sees it: a hole in the keep window still renders the page view’s facts', async () => {
		const [first] = await page_view(ALICE);
		const answers_writes: Handle = async ({ event, resolve }) =>
			event.request.method === 'POST' ? new Response('saved') : resolve(event);
		const request = new Request(`${ORIGIN}/settings`, {
			method: 'POST',
			headers: { ...ALICE.headers }
		});
		const event = event_for(request, ALICE);
		const ogygia = handle();
		const page = async () => new Response('page');
		// as `sequence(answers_writes, ogygia)` runs them
		const saved = await with_request_store({ event, state: {} } as never, async () =>
			answers_writes({
				event,
				resolve: (e: unknown) => ogygia({ event: e, resolve: page } as never)
			} as never)
		);
		expect(await saved.text()).toBe('saved');
		expect(await hole(first, ALICE)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});

	it('a write from another address (a browser that moved network): a hole in the keep window still renders the page view’s facts', async () => {
		const page_at = {
			headers: { cookie: 'who=alice', 'user-agent': 'UA' },
			address: '198.51.100.4'
		};
		const write_at = {
			headers: { cookie: 'who=alice', 'user-agent': 'UA' },
			address: '2001:db8::4'
		};
		const [first] = await page_view(page_at);
		await write(write_at, 'command');
		expect(await hole(first, page_at)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});

	it('a GET that changes what the server holds is not a write: a hole in the keep window still renders the page view’s facts', async () => {
		const [first] = await page_view(ALICE);
		await serve(new Request(`${ORIGIN}/logout`, { headers: { ...ALICE.headers } }), ALICE);
		expect(await hole(first, ALICE)).toContain('<p>alice@page</p>');
		expect(lookups).toHaveLength(0);
	});
});

describe('a page view that is not a 2xx keeps nothing', () => {
	it('a page that answered with an error status keeps nothing: its holes look the page up', async () => {
		const request = new Request(PAGE, { headers: { ...ALICE.headers } });
		const endpoints: string[] = [];
		await serve(request, ALICE, async () => {
			record_page(
				{
					data: { who: 'layout-only@error' },
					url: { href: PAGE },
					params: {},
					route: { id: '/landing' }
				},
				false
			);
			endpoints.push(mint_server_region(FIRST, {}, 0) + kit_page_version(FIRST));
			return new Response('<!doctype html><html><head></head><body>error</body></html>', {
				status: 500,
				headers: { 'content-type': 'text/html' }
			});
		});
		const out = await hole(endpoints[0], ALICE);
		expect(lookups).toHaveLength(1);
		expect(given(out)).toBe('alice');
	});
});

describe('P1 (r2): the plain text is JSON only of data JSON gives back whole', () => {
	const shared = { n: 1 };
	const cycle: Record<string, unknown> = {};
	cycle.self = cycle;
	const none = (...values: unknown[]) => values.map((v) => plain_facts({ v }));

	it('a value JSON writes by its own toJSON (a URL, a Date given one), an invalid Date, or an own __proto__ key devalue refuses, is not plain', () => {
		expect(
			none(
				new URL('https://x.test/'),
				{ toJSON: () => 'x' },
				Object.assign(new Date(0), { toJSON: () => 'x' }),
				new Date(Number.NaN),
				JSON.parse('{"__proto__":{"p":1}}')
			)
		).toEqual([null, null, null, null, null]);
	});

	it('data holding Dates is plain: its text is JSON, its Dates are noted by place, and they come back as Dates', () => {
		const value = {
			at: new Date(0),
			list: [{ when: new Date(Date.UTC(275_760, 0, 1)) }, '1970-01-01T00:00:00.000Z'],
			'a.b': { c: new Date(-1) }
		};
		const plain = plain_facts(value)!;
		expect(plain.text).toBe(JSON.stringify(value));
		expect(JSON.parse(plain.dates)).toEqual([['at'], ['list', 0, 'when'], ['a.b', 'c']]);
		expect(devalue.stringify(revive_dates(JSON.parse(plain.text), plain.dates))).toBe(
			devalue.stringify(value)
		);
	});

	it('the same JSON with a Date in another place carries another pv', async () => {
		const [as_date] = await page_view(ALICE, [[FIRST, 0]], [], PAGE, { at: new Date(0) });
		const [as_text] = await page_view(ALICE, [[FIRST, 0]], [], PAGE, {
			at: '1970-01-01T00:00:00.000Z'
		});
		expect(pv_of(as_date)).not.toBe(pv_of(as_text));
	});

	it('any value plain_facts writes comes back, its Dates put back, as devalue writes it', () => {
		const shared = { n: 1 };
		const leaf = fc.oneof(
			fc.string(),
			fc.double(),
			fc.integer(),
			fc.boolean(),
			fc.date({ noInvalidDate: false }),
			fc.constantFrom(null, undefined, -0, Number.NaN, Infinity, shared, new Map([[1, 2]]))
		);
		const value = fc.letrec((tie) => ({
			node: fc.oneof(
				{ depthSize: 'small' },
				leaf,
				fc.array(tie('node'), { maxLength: 4 }),
				fc.dictionary(fc.string(), tie('node'), { maxKeys: 4 }),
				fc.array(tie('node'), { maxLength: 3 }).map((a) => {
					const sparse = [...a];
					sparse.length += 1;
					return sparse;
				}),
				tie('node').map((v) => ({ v, [Symbol('s')]: 1 })),
				tie('node').map((v) => ({ shared: v, again: v }))
			)
		})).node;
		fuzz(
			value,
			(v) => {
				const plain = plain_facts(v);
				if (plain === null) return;
				expect(devalue.stringify(revive_dates(JSON.parse(plain.text), plain.dates))).toBe(
					devalue.stringify(v)
				);
			},
			{ runs: 3000 }
		);
	});

	it('data that throws as it is read, or is too deep to walk, is not plain', () => {
		let deep: unknown = 1;
		for (let i = 0; i < 100_000; i++) deep = [deep];
		const throws = {
			get v() {
				throw new Error('read');
			}
		};
		expect([plain_facts(throws), plain_facts(deep)]).toEqual([null, null]);
	});

	it('an object with a symbol key, which devalue refuses, is not plain', () => {
		expect(none({ a: 1, [Symbol('s')]: 2 })).toEqual([null]);
	});

	it('-0, NaN and Infinity, which JSON writes as 0 or null, are not plain', () => {
		expect(none(-0, NaN, Infinity, -Infinity)).toEqual([null, null, null, null]);
	});

	it('undefined, a hole in an array, a function, a symbol, a bigint, a cycle and a shared object are not plain', () => {
		expect(
			// oxlint-disable-next-line no-sparse-arrays -- the case is a hole in an array
			none(undefined, [undefined], [1, , 3], () => 1, Symbol('x'), 1n, cycle, {
				a: shared,
				b: shared
			})
		).toEqual([null, null, null, null, null, null, null, null]);
	});

	it('an object whose prototype is not Object.prototype (a Map, a Set, a class, a null prototype, a typed array) is not plain', () => {
		expect(
			none(
				new Map(),
				new Set([1]),
				new (class Point {
					x = 1;
				})(),
				Object.assign(Object.create(null), { k: 1 }),
				new Uint8Array([1]),
				new (class List extends Array {})()
			)
		).toEqual([null, null, null, null, null, null]);
	});

	it('plain data parses back equal, key order and all', () => {
		const value = JSON.parse(
			'{"b":1,"a":[1,2.5,"</script>\\u2028",null,true,{"x":{"y":1}}],"1":"one","e":1e21}'
		);
		const plain = plain_facts(value)!;
		expect(plain).toEqual({ text: JSON.stringify(value), dates: '' });
		expect(devalue.stringify(JSON.parse(plain.text))).toBe(devalue.stringify(value));
	});
});

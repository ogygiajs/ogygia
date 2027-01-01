/**
 * ogygia's real server handle, with the page store in it (`postrender()`), behind each fake CDN
 * (`@ogygia/tooling/cdn`).
 *
 * THE ORACLE is differential: whatever a visitor gets through the CDN is what the origin, with no
 * cache of any kind, would answer that visitor now, or would have within the staleness the answer
 * itself declares (`max-age` + `s-maxage` + `stale-while-revalidate`). A well set up CDN passes
 * every scenario. The hostile one fails some, and each failure is asserted with why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { with_request_store } from '@sveltejs/kit/internal/server';
import type { RequestEvent } from '@sveltejs/kit';
import { FakeCdn, PROFILES, chain, type Origin, type Profile } from '@ogygia/tooling/cdn';

vi.mock('$app/env', () => ({ building: false, dev: false, version: 'test' }));
vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/session-cookie', () => ({ session_cookie: 'session' }));

const { IDS, world, listed, oracle } = vi.hoisted(() => ({
	/** true while the oracle renders: it reads no kept render and keeps none */
	oracle: { asking: false },
	IDS: { prices: 'abcdef0123c1', cart: 'abcdef0123c2', shelf: 'abcdef0123c3', own: 'abcdef0123c4' },
	/** what the content is now, and since when each version was */
	world: { version: 1, history: [{ version: 1, since: 0 }] },
	listed: { plugins: [] as unknown[] }
}));

/** A region that renders what `read` finds on the request it is rendered with. */
const renders = (read: (event: RequestEvent) => string) => async () => {
	const { get_request_event } = await import('ogygia:server');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			$$renderer.push(read(get_request_event() as RequestEvent));
		}
	};
};

const regions: Record<string, () => Promise<unknown>> = {
	[IDS.prices]: renders(() => `<p>prices v${world.version}</p>`),
	[IDS.cart]: renders(
		(e) => `<p>cart of ${e.cookies.get('who') ?? 'nobody'} v${world.version}</p>`
	),
	// a cart that is never kept: it reads where its visitor is
	[IDS.own]: renders(
		(e) => `<p>cart of ${e.cookies.get('who') ?? 'nobody'} at ${e.getClientAddress() && 'home'}</p>`
	),
	// a public shell around a hole of the visitor's own
	[IDS.shelf]: async () => {
		const { mint_server_region } = await import('../src/server/region-endpoint.ts');
		return {
			default: ($$renderer: { push(s: string): void }) => {
				$$renderer.push(
					`<h2>shelf v${world.version}</h2><a href="${mint_server_region(IDS.cart, {}, 60)}"></a>`
				);
			}
		};
	}
};

vi.mock('../src/server/render-cache.ts', async (original) => {
	const real = await original<typeof import('../src/server/render-cache.ts')>();
	const cached_render: typeof real.cached_render = (body, cache, report, signal) =>
		real.cached_render(body, oracle.asking ? undefined : cache, report, signal);
	return { ...real, cached_render };
});

vi.mock('ogygia:server/server-plugins', () => ({
	get plugins() {
		return listed.plugins;
	},
	plugin_count: 1,
	measures: 0
}));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions }),
	region_url: Object.fromEntries(Object.keys(regions).map((id) => [id, `/${id}.js`])),
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: {},
	route_page_nodes: null
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
// (after core's source: the page store reads core's build, `@ogygia/core`, and the process-wide
// slots are made by the first copy of core to load. Made by the build's, core's source finds slots
// of another copy, and every cached hole's render waits forever)
const { postrender } = await import('../../postrender/src/postrender.ts');
const { memory } = await import('../../postrender/src/backends/memory.ts');
type Store = ReturnType<typeof postrender>;
/** A page store as an app would make one: kept for a minute. */
const page_store = (): Store =>
	postrender({ backend: memory({ maxBytes: 1 << 22 }), fresh: { ttl: 60, sie: 0 } });

const ORIGIN = 'https://app.test';

interface Visitor {
	readonly name: string;
	readonly cookie: string;
}
/** signed in: the app's `sessionCookie` is `session` */
const alice: Visitor = { name: 'alice', cookie: 'who=alice; session=alice' };
const bob: Visitor = { name: 'bob', cookie: 'who=bob; session=bob' };
/** not signed in, but with a cart of their own: their hole addresses are the same */
const carol: Visitor = { name: 'carol', cookie: 'who=carol' };
const dan: Visitor = { name: 'dan', cookie: 'who=dan' };
const anyone: Visitor = { name: 'anyone', cookie: '' };

const cookies_of = (header: string): Record<string, string> =>
	Object.fromEntries(
		header
			.split(';')
			.map((c) => c.trim().split('='))
			.filter((c) => c.length === 2)
	);

function event_of(request: Request): RequestEvent {
	const jar = cookies_of(request.headers.get('cookie') ?? '');
	return {
		url: new URL(request.url),
		request,
		getClientAddress: () => `198.51.100.${++addresses % 250}`,
		cookies: {
			get: (n: string) => jar[n],
			getAll: () => Object.entries(jar).map(([name, value]) => ({ name, value })),
			set: () => {},
			delete: () => {},
			serialize: () => ''
		},
		locals: {},
		route: { id: null },
		params: {},
		isDataRequest: false,
		isRemoteRequest: false,
		setHeaders() {},
		platform: undefined,
		fetch: async () => new Response('{}')
	} as unknown as RequestEvent;
}
let addresses = 0;

const attr = (url: string): string => url.replaceAll('&', '&amp;');

/** The app's pages, as Kit would render them. */
function page(event: RequestEvent): Response {
	const document = (body: string) =>
		new Response(`<!doctype html><html><head></head><body>${body}</body></html>`, {
			headers: { 'content-type': 'text/html' }
		});
	switch (event.url.pathname) {
		case '/news':
			return document(`<h1>news v${world.version}</h1>`);
		case '/account':
			return document(
				`<h1>account of ${event.cookies.get('who') ?? 'nobody'} v${world.version}</h1>`
			);
		case '/stitched':
			return document(
				`<h1>stitched v1</h1><ogygia-region entry="" render="defer" when="load" stitch="edge" endpoint="${attr(mint_server_region(IDS.cart, {}))}">loading</ogygia-region>`
			);
		case '/stitched-own':
			return document(
				`<h1>stitched v1</h1><ogygia-region entry="" render="defer" when="load" stitch="edge" endpoint="${attr(mint_server_region(IDS.own, {}))}">loading</ogygia-region>`
			);
		default:
			return new Response('not found', { status: 404 });
	}
}

/** The origin: ogygia's handle, with `store` in it, over the app's pages. */
const origin_with = (store: Store): Origin => {
	const ogygia = handle({ postrender: store });
	return (request) => {
		const event = event_of(request);
		return with_request_store({ event, state: {} } as never, () =>
			Promise.resolve(ogygia({ event, resolve: async (inner) => page(inner) }))
		);
	};
};

const request_for = (url: string, who: Visitor): Request =>
	new Request(new URL(url, ORIGIN), {
		headers: { 'sec-fetch-site': 'same-origin', ...(who.cookie ? { cookie: who.cookie } : {}) }
	});

/** A capability's expiry and signature move with the clock: not what the oracle compares. */
const comparable = (text: string): string =>
	text
		.replaceAll(/<!--.?-->/g, '')
		.replaceAll(/\b(exp|sig)=[\w-]+/g, '$1=*')
		.replaceAll(/<meta name="ogygia-stored"[^>]*>/g, '');

interface Answer {
	readonly status: number;
	readonly body: string;
	readonly cache: string;
}

const read = async (response: Response): Promise<Answer> => ({
	status: response.status,
	body: await response.text(),
	cache: response.headers.get('cache-control') ?? ''
});

/** The seconds an answer says it may be old. */
const declared = (cache: string): number => {
	const seconds = (name: string): number =>
		Number(new RegExp(`(?:^|[ ,])${name}=(\\d+)`).exec(cache)?.[1] ?? 0);
	return seconds('max-age') + seconds('s-maxage') + seconds('stale-while-revalidate');
};

/** An app behind `layers` of CDN (the first nearest the visitor), judged answer by answer. */
function deploy(layers: readonly Profile[]) {
	const caches = layers.map((profile) => new FakeCdn(profile, { now: Date.now }));
	const store = page_store();
	const origin = origin_with(store);
	const through = chain(caches, (request) => origin(request));
	/** every way an answer differed from the origin's, empty for a CDN that behaves */
	const wrong: string[] = [];

	/** What the origin says with nothing cached anywhere, were the content at `version`. */
	async function truth(url: string, who: Visitor, version: number): Promise<Answer> {
		const now = world.version;
		world.version = version;
		oracle.asking = true;
		const fresh = origin_with(page_store());
		// (an ESI edge with nothing in it: assembles, keeps nothing from before)
		const esi = layers.some((l) => l.esi);
		const cold = new FakeCdn(esi ? PROFILES.akamai : PROFILES.none, { now: Date.now });
		try {
			// (a stored page is the anonymous render for everyone once someone anonymous asked)
			if (!url.startsWith('/__ogygia__') && url !== '/account')
				await (await cold.fetch(request_for(url, anyone), fresh)).text();
			return await read(await cold.fetch(request_for(url, who), fresh));
		} finally {
			world.version = now;
			oracle.asking = false;
		}
	}

	return {
		caches,
		wrong,
		get hits() {
			return caches.reduce((n, c) => n + c.hits, 0);
		},
		/** `who` asks for `url` through the CDN, and the oracle judges what they got. After a purge
		 *  of `url`, no staleness is allowed: only what the origin says now. */
		async ask(url: string, who: Visitor, purged = false): Promise<Answer> {
			const got = await read(await through(request_for(url, who)));
			await Promise.all(caches.map((c) => c.settled()));
			const since = Date.now() - (purged ? 0 : declared(got.cache) * 1000);
			const lived = world.history.filter(
				(h, i) => (world.history[i + 1]?.since ?? Infinity) > since
			);
			let expected: Answer | undefined;
			let matched = false;
			for (const { version } of lived.reverse()) {
				const t = await truth(url, who, version);
				expected ??= t;
				if (t.status === got.status && comparable(t.body) === comparable(got.body)) {
					matched = true;
					break;
				}
			}
			if (!matched)
				wrong.push(
					`${who.name} ${url.split('&')[0]}: got ${got.status} ${comparable(got.body)} | origin ${expected!.status} ${comparable(expected!.body)}`
				);
			return got;
		},
		/** The content changes, and the app clears its own caches as a publish does. */
		async publish(path?: string): Promise<void> {
			world.history.push({ version: ++world.version, since: Date.now() });
			render_cache_clear();
			if (path) {
				await store.evict({ path });
				for (const cache of caches) cache.purge({ path });
			}
		}
	};
}

type App = ReturnType<typeof deploy>;

const wait = (seconds: number): void => void vi.advanceTimersByTime(seconds * 1000);

const hole_address = (html: string): string =>
	/href="([^"]+)"/.exec(html)![1]!.replaceAll('&amp;', '&');

/** A hole's address as a page rendered for `who` would carry it. */
async function minted(who: Visitor, id: string, max_age: number, s_max_age = 0): Promise<string> {
	const event = event_of(request_for('/', who));
	return with_request_store({ event, state: {} } as never, async () =>
		mint_server_region(id, {}, max_age, false, s_max_age)
	);
}

const everyone = [alice, bob, carol, dan, anyone];

const SCENARIOS = {
	async 'a public hole'(app: App) {
		const url = await minted(anyone, IDS.prices, 60, 300);
		for (const who of everyone) await app.ask(url, who);
		wait(30);
		await app.publish();
		for (const who of everyone) await app.ask(url, who);
		wait(400);
		for (const who of everyone) await app.ask(url, who);
	},
	async 'a hole of the visitor’s own inside a public one'(app: App) {
		const url = await minted(anyone, IDS.shelf, 60, 300);
		for (const who of [alice, bob, carol, dan]) {
			const shelf = await app.ask(url, who);
			const cart = hole_address(shelf.body);
			await app.ask(cart, who);
			await app.ask(cart, who);
		}
	},
	async 'a private maxAge hole'(app: App) {
		const of_alice = await minted(alice, IDS.cart, 60);
		const of_bob = await minted(bob, IDS.cart, 60);
		const unsigned = await minted(carol, IDS.cart, 60);
		for (let round = 0; round < 2; round++) {
			await app.ask(of_alice, alice);
			await app.ask(of_bob, bob);
			await app.ask(unsigned, carol);
			await app.ask(unsigned, dan);
			// (an address copied to another signed-in visitor: refused, never their copy)
			await app.ask(of_alice, bob);
		}
	},
	async 'renewal of an expired hole address'(app: App) {
		const shared = await minted(anyone, IDS.prices, 60, 300);
		const own = await minted(carol, IDS.cart, 60);
		await app.ask(shared, alice);
		await app.ask(own, carol);
		wait(2 * 3600);
		for (const who of [carol, dan]) {
			await app.ask(shared, who);
			await app.ask(`${shared}&renew=1`, who);
			await app.ask(own, who);
			await app.ask(`${own}&renew=1`, who);
		}
	},
	async 'the OGYGIA_PUBLIC_CACHE=off kill switch'(app: App) {
		const url = await minted(anyone, IDS.prices, 60, 300);
		vi.stubEnv('OGYGIA_PUBLIC_CACHE', 'off');
		for (const who of everyone) expect((await app.ask(url, who)).status).toBe(200);
		await app.publish();
		wait(400);
		for (const who of everyone) await app.ask(url, who);
	},
	async 'a stored page'(app: App) {
		// (someone anonymous first: only their render is stored)
		const crowd = [anyone, ...everyone];
		for (const who of crowd) await app.ask('/news', who);
		wait(5);
		await app.publish('/news');
		for (const who of crowd) await app.ask('/news', who, true);
	},
	async 'a page that is its visitor’s own'(app: App) {
		for (const who of [carol, dan, alice, carol]) await app.ask('/account', who);
	},
	async 'a stitched page (ESI)'(app: App) {
		for (const who of [anyone, carol, dan, carol]) await app.ask('/stitched', who);
	}
} satisfies Record<string, (app: App) => Promise<void>>;

type Scenario = keyof typeof SCENARIOS;
const NAMES = Object.keys(SCENARIOS) as Scenario[];

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'performance'] });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	world.version = 1;
	world.history = [{ version: 1, since: 0 }];
	render_cache_clear();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

const WELL_BEHAVED: Record<string, readonly Profile[]> = {
	'no CDN': [PROFILES.none],
	'a by-the-book cache': [PROFILES.rfc],
	Akamai: [PROFILES.akamai],
	CloudFront: [PROFILES.cloudfront],
	'CloudFront with ESI': [{ ...PROFILES.cloudfront, esi: true }],
	Cloudflare: [PROFILES.cloudflare],
	'Akamai in front of CloudFront': [PROFILES.akamai, PROFILES.cloudfront]
};

describe.each(Object.entries(WELL_BEHAVED))('behind %s', (_name, layers) => {
	it.each(NAMES)('%s: every visitor gets what the origin would give them', async (name) => {
		const app = deploy(layers);
		await SCENARIOS[name](app);
		expect(app.wrong).toEqual([]);
	});
});

describe('the CDN really is in the way', () => {
	it.each<[Scenario, boolean]>([
		['a public hole', true],
		['a stored page', true],
		['a stitched page (ESI)', true],
		['a private maxAge hole', false],
		['a page that is its visitor’s own', false],
		['the OGYGIA_PUBLIC_CACHE=off kill switch', false]
	])('%s is served from its copies: %s', async (name, from_cache) => {
		const app = deploy([PROFILES.akamai]);
		await SCENARIOS[name](app);
		expect(app.hits > 0).toBe(from_cache);
	});

	it('a copy kept before the kill switch lives on until a purge', async () => {
		const app = deploy([PROFILES.rfc]);
		const url = await minted(anyone, IDS.prices, 60, 300);
		await app.ask(url, alice);
		vi.stubEnv('OGYGIA_PUBLIC_CACHE', 'off');
		expect((await app.ask(url, bob)).cache).toContain('s-maxage=300');
		app.caches[0]!.purge();
		expect((await app.ask(url, bob)).cache).toBe('private, max-age=60');
		expect(app.wrong).toEqual([]);
	});
});

/** What `scenario` gets wrong behind `layers`. */
async function failures(layers: readonly Profile[], scenario: Scenario): Promise<string[]> {
	const app = deploy(layers);
	await SCENARIOS[scenario](app);
	return app.wrong;
}

describe('a CDN set up wrong, and what it breaks', () => {
	it('one that drops the query string answers a hole with another hole: the address IS the query', async () => {
		const wrong = await failures(
			[{ ...PROFILES.rfc, query: false }],
			'a hole of the visitor’s own inside a public one'
		);
		// the public shelf is stored under the endpoint's bare path and then answers for the cart
		expect(wrong.join('\n')).toMatch(/got 200 <h2>shelf.*origin 200 <p>cart of/);
	});

	it('one that caches everything gives one visitor another’s cart: it ignores `private`', async () => {
		const wrong = await failures([{ ...PROFILES.rfc, force_ttl: 3600 }], 'a private maxAge hole');
		expect(wrong.join('\n')).toMatch(/dan .*got 200 <p>cart of carol/);
		// (a signed-in visitor's cart is private to its browser: `private, no-store` and `Vary:
		// Cookie`, which this CDN still keys by, so another visitor's request misses it)
		expect(wrong.join('\n')).not.toMatch(/bob .*got 200 <p>cart of alice/);
	});

	it('one that caches everything gives one visitor another’s page', async () => {
		const wrong = await failures(
			[{ ...PROFILES.rfc, force_ttl: 3600 }],
			'a page that is its visitor’s own'
		);
		expect(wrong.join('\n')).toMatch(/dan \/account: got 200 .*account of carol/);
	});

	it('one that overrides TTLs serves a public hole past the staleness it declared', async () => {
		const wrong = await failures([{ ...PROFILES.rfc, force_ttl: 3600 }], 'a public hole');
		expect(wrong.join('\n')).toMatch(/got 200 <p>prices v1<\/p> \| origin 200 <p>prices v2/);
	});

	it('the hostile profile fails exactly where a visitor or a version can be mixed up', async () => {
		const failed: Scenario[] = [];
		for (const name of NAMES) {
			world.version = 1;
			world.history = [{ version: 1, since: 0 }];
			if ((await failures([PROFILES.hostile], name)).length > 0) failed.push(name);
		}
		// not the stored page: it is the same for everyone and a publish purges it. Not the
		// stitched page: this CDN has no ESI, so everyone gets the same raw shell
		expect(failed).toEqual([
			'a public hole',
			'a hole of the visitor’s own inside a public one',
			'a private maxAge hole',
			'renewal of an expired hole address',
			'the OGYGIA_PUBLIC_CACHE=off kill switch',
			'a page that is its visitor’s own'
		]);
	});

	it('a shared cache in front of the ESI edge keeps one visitor’s assembled page for all', async () => {
		// the assembled answer still says `public, s-maxage` (the shell's headers), so the ESI edge
		// must be the one nearest the visitor. (The hole is one no store keeps: a hole the store
		// keeps is the anonymous render for everyone, as a stored page is.)
		const app = deploy([PROFILES.cloudfront, PROFILES.akamai]);
		for (const who of [anyone, carol]) await app.ask('/stitched-own', who);
		expect(app.wrong.join('\n')).toMatch(/carol \/stitched-own: got 200 .*cart of nobody/);
	});
});

describe('known bug: a stored page’s holes and `sessionCookie`', () => {
	// The hole on a stored page is signed for no session, and the endpoint checks it against the
	// visitor's: a signed-in visitor is refused (403). An ESI edge has already cut the fallback, so
	// they see nothing at all. The oracle cannot see it (the origin refuses them too). Remove
	// `.fails` with the fix.
	it.fails('a signed-in visitor of a stitched page gets their own hole', async () => {
		const app = deploy([PROFILES.akamai]);
		await app.ask('/stitched', anyone);
		expect((await app.ask('/stitched', alice)).body).toContain('cart of alice');
	});
});

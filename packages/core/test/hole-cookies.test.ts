// A cookie a server island writes with `event.cookies.set` while it renders reaches the browser
// on the hole's own answer, and a render that wrote one is never kept for the next call.
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
const { ID } = vi.hoisted(() => ({ ID: 'abcdef0123ac' }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({
		regions: { [ID]: () => import('./_fixtures/CookieWritingHole.svelte') }
	}),
	region_url: { [ID]: '/x.js' },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: null,
	route_page_nodes: null
}));

vi.stubEnv('OGYGIA_SECRET', 'a-stable-secret-for-this-deploy');
const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { render_cache_clear } = await import('../src/server/render-cache.ts');
const { set_request_event_stub } = await import('./_stubs/server.request-event.ts');

afterEach(() => {
	set_request_event_stub(null);
	render_cache_clear();
	vi.restoreAllMocks();
});

function kit_event(url: URL, init?: RequestInit) {
	const jar = new Map<string, string>();
	return {
		url,
		request: new Request(url, init),
		getClientAddress: () => '203.0.113.9',
		cookies: {
			get: (n: string) => jar.get(n),
			getAll: () => [...jar].map(([name, value]) => ({ name, value })),
			set(n: string, v: string) {
				jar.set(n, v);
			},
			delete(n: string) {
				jar.delete(n);
			},
			serialize: (n: string, v: string, o: { path: string }) => `${n}=${v}; Path=${o.path}`
		},
		route: { id: null },
		params: {},
		isDataRequest: false,
		isSubRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	};
}

async function get(h: ReturnType<typeof handle>, call: string) {
	const event = kit_event(new URL(call, 'https://app.test'));
	set_request_event_stub(() => event);
	const res = await h({ event, resolve: async () => new Response('page') } as never);
	set_request_event_stub(null);
	return { status: res.status, body: await res.text(), cookies: res.headers.getSetCookie() };
}

it("a cookie a server island sets while it renders reaches the hole's GET answer", async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const got = await get(handle(), mint_server_region(ID, {}));
	expect(got.status).toBe(200);
	expect(got.body).toContain('rendered');
	expect(got.cookies).toEqual(['app_pref=b; Path=/']);
});

it('a hole with a maxAge whose render set a cookie renders again for the next call, and sets it again', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	const h = handle();
	const call = mint_server_region(ID, {}, 60);
	const first = await get(h, call);
	const second = await get(h, call);
	expect(first.cookies).toEqual(['app_pref=b; Path=/']);
	expect(second.cookies).toEqual(['app_pref=b; Path=/']);
});

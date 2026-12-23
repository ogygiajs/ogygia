// A batch's headers leave before its holes render, so a cookie a batched hole writes with
// `event.cookies.set` cannot ride the batch's answer: the write is refused with
// `cookie_after_answer`, the hole's parcel is left out, and the hole fetches on its own (where its
// answer carries the cookie).
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
const { ID } = vi.hoisted(() => ({ ID: 'abcdef0123ad' }));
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
const { set_request_event_stub } = await import('./_stubs/server.request-event.ts');

afterEach(() => {
	set_request_event_stub(null);
	vi.restoreAllMocks();
});

it('a cookie a batched hole sets is refused with cookie_after_answer, never dropped without a word', async () => {
	const said: string[] = [];
	vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => void said.push(a.join(' ')));
	vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => void said.push(a.join(' ')));
	const calls = [mint_server_region(ID, { n: 1 }), mint_server_region(ID, { n: 2 })];
	const u = new URL(calls[0]!.slice(0, calls[0]!.indexOf('?')), 'https://app.test');
	const jar = new Map<string, string>();
	const event = {
		url: u,
		request: new Request(u, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(calls)
		}),
		getClientAddress: () => '203.0.113.9',
		cookies: {
			get: (n: string) => jar.get(n),
			getAll: () => [...jar].map(([name, value]) => ({ name, value })),
			set(n: string, v: string) {
				jar.set(n, v);
			},
			delete() {},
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
	set_request_event_stub(() => event);
	const res = await handle()({ event, resolve: async () => new Response('page') } as never);
	const body = await res.text();
	expect(res.status).toBe(200);
	expect(res.headers.getSetCookie()).toEqual([]);
	expect(body).not.toContain('rendered');
	expect(said.some((line) => line.includes('cookie_after_answer'))).toBe(true);
});

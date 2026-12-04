// A router-fetched page that is rendered in another form than the whole document (an answer for
// the app's own pass, or a server-delta render that skips the regions the browser holds) must be
// marked so: a plugin that stores pages by URL would otherwise keep the partial copy and serve it
// to a full page load.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/rate-limit', () => ({ rate_limit: { max: 0, windowMs: 60_000 } }));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: {} }),
	region_url: {},
	region_name: {},
	region_render: {},
	region_reads_page_data: null,
	route_page_nodes: null
}));

const { handle } = await import('../src/hooks.ts');
const { facts_of } = await import('../src/plugin/facts.ts');

function event(headers: Record<string, string>) {
	const u = new URL('/a', 'https://app.test');
	return {
		url: u,
		request: new Request(u, { headers }),
		getClientAddress: () => '203.0.113.7',
		cookies: { get: () => undefined },
		route: { id: '/a' },
		params: {},
		isDataRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	} as never as { request: Request };
}

/** Whether the page render of a request with `headers` was marked as not the whole document. */
async function answer_form(headers: Record<string, string>): Promise<boolean> {
	const e = event(headers);
	let seen: boolean | undefined;
	await handle()({
		event: e,
		resolve: async () => {
			seen = facts_of(e.request).answerForm;
			return new Response('page', { headers: { 'content-type': 'text/html' } });
		}
	} as never);
	return seen!;
}

const flag = globalThis as { __OGYGIA_SERVER_DELTA__?: boolean };
afterEach(() => {
	delete flag.__OGYGIA_SERVER_DELTA__;
});

describe('a router-fetched page under server delta', () => {
	it('is marked as not the whole document, so no plugin stores it as the page', async () => {
		flag.__OGYGIA_SERVER_DELTA__ = true;
		expect(await answer_form({ 'x-ogygia-spa': '1', 'x-ogygia-known': 'a1' })).toBe(true);
	});

	it('a full page load under server delta is the whole document', async () => {
		flag.__OGYGIA_SERVER_DELTA__ = true;
		expect(await answer_form({})).toBe(false);
	});

	it('without server delta or a pass, a router fetch gets the whole document', async () => {
		expect(await answer_form({ 'x-ogygia-spa': '1' })).toBe(false);
	});
});

// A render the app's pass cut short (`HtmlPass.cut`): the request's facts name it, so no store keeps
// the page for another visitor, and a hole answer it cut goes out `no-store` (#2581).
import { describe, expect, it, vi } from 'vitest';

const { pass } = vi.hoisted(() => ({
	pass: {
		cut: null as string | null,
		document: async (html: string) => ({ html, head: '', body: '' }),
		region: async (html: string) => html
	}
}));

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/rate-limit', () => ({ rate_limit: { max: 1000, windowMs: 60_000 } }));
vi.mock('ogygia:server/server-plugins', () => ({
	plugins: [
		{
			name: 'shaper',
			options: undefined,
			server: {
				pass: () => ({
					document: pass.document,
					region: pass.region,
					cut: () => pass.cut
				})
			}
		}
	],
	plugin_count: 1,
	measures: 0
}));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
const ID = 'abcdef012345';
vi.mock('ogygia:server/server-manifest', async () => {
	const tiny = await import('./_fixtures/Tiny.svelte');
	return {
		load_server_regions: async () => ({ regions: { [ID]: async () => tiny } }),
		region_url: { [ID]: '/_app/x.js' },
		region_name: {},
		region_render: {},
		render_region: {},
		region_reads_page_data: null,
		route_page_nodes: null
	};
});

const { handle } = await import('../src/hooks.ts');
const { with_request_store } = await import('@sveltejs/kit/internal/server');
const { facts_of } = await import('../src/plugin/facts.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');

function event(url: string) {
	const u = new URL(url, 'https://app.test');
	return {
		url: u,
		request: new Request(u),
		getClientAddress: () => '203.0.113.7',
		cookies: { get: () => undefined, getAll: () => [] },
		route: { id: null },
		params: {},
		isDataRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	};
}

async function page(
	cut: string | null,
	cache = 'public, s-maxage=600'
): Promise<{ cut: string | null; cache: string | null }> {
	pass.cut = cut;
	const ev = event('/p');
	const res = await with_request_store({ event: ev, state: {} } as never, () =>
		handle()({
			event: ev as never,
			resolve: async (_, opts) => {
				const html =
					(await opts!.transformPageChunk!({
						html: '<!doctype html><html><head></head><body><p>page</p></body></html>',
						done: true
					})) ?? '';
				return new Response(html, {
					headers: { 'content-type': 'text/html', 'cache-control': cache }
				});
			}
		})
	);
	return { cut: facts_of(ev.request).cut, cache: res.headers.get('cache-control') };
}

async function hole(cut: string | null): Promise<string | null> {
	pass.cut = cut;
	const ev = event(mint_server_region(ID, {}, 60));
	const res = await handle()({ event: ev as never, resolve: async () => new Response('page') });
	expect(res.status).toBe(200);
	return res.headers.get('cache-control');
}

const noted: [string, string][] = [];
(globalThis as { noted?: (fact: string, detail: string) => void }).noted = (fact, detail) =>
	void noted.push([fact, detail]);

describe('a render the app’s pass cut short', () => {
	it('a cut page and a cut hole answer are noted to a simulated platform as `render.cut`; a whole one is not', async () => {
		noted.length = 0;
		await page(null);
		await hole(null);
		expect(noted).toEqual([]);
		await page('<x-box> rewrite_element_failed');
		await hole('the request was cancelled');
		expect(noted).toEqual([
			['render.cut', '<x-box> rewrite_element_failed'],
			['render.cut', 'the request was cancelled']
		]);
	});

	it('a whole page has no cut in its facts; a cut one names what was left undone', async () => {
		expect((await page(null)).cut).toBeNull();
		expect((await page('the request was cancelled')).cut).toBe('the request was cancelled');
	});

	it('a cut page goes out no-store over the app’s shared cache header; a whole one keeps it', async () => {
		expect((await page(null)).cache).toBe('public, s-maxage=600');
		expect((await page('<x-box> rewrite_element_failed')).cache).toBe('no-store');
	});

	it('a hole answer the pass cut goes out no-store; a whole one keeps its own cache life', async () => {
		expect(await hole(null)).not.toBe('no-store');
		expect(await hole('the request was cancelled')).toBe('no-store');
	});
});

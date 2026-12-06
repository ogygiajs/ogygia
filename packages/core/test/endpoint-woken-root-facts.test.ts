/**
 * A WOKEN REGION THE ISLANDS ENDPOINT RENDERS BRINGS THE PAGE KEYS ITS OWN ISLAND READS (#2573,
 * review of #2574). A remote query that returns a held region without awaiting it sends a ticket,
 * and the browser fetches the region from the endpoint. The region's root is no `Region` of the
 * render, so nothing inside it asks for its own island's keys: its answer must, or it hydrates with
 * `page.data` missing what its HTML was rendered from.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as devalue from 'devalue';
import { with_request_store } from '@sveltejs/kit/internal/server';

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));

const { WHO } = vi.hoisted(() => ({ WHO: 'abcdef0123e1' }));

/** A region that renders whom its page's data says the visitor is. */
const reads_who = async () => {
	const { kit_render_context } = await import('../src/server/kit-context.ts');
	return {
		default: ($$renderer: { push(s: string): void }) => {
			const request = kit_render_context().get('__request__') as {
				page: { data: { who?: string } };
			};
			$$renderer.push(`<p>${request.page.data.who ?? 'nobody'}</p>`);
		}
	};
};

vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: { [WHO]: reads_who } }),
	region_url: { [WHO]: '/who.js' },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: { [WHO]: true },
	route_page_nodes: null
}));

const { set_page_keys, set_reads_page } = await import('./_stubs/server.region-deps.ts');
const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { reset_page_lookups } = await import('../src/server/render-page.ts');

const ORIGIN = 'https://app.test';
const PAGE = `${ORIGIN}/landing`;
const FACTS = '<script type="application/ogygia-page-facts">';

/** The browser's fetch of `endpoint` from the landing page, whose lookup answers `who` and a key
 *  no island reads. */
function fetch_region(endpoint: string): Promise<string> {
	const request = new Request(new URL(endpoint, ORIGIN), {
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
		isRemoteRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {},
		fetch: async () =>
			new Response(
				`${JSON.stringify({
					type: 'data',
					nodes: [
						{
							type: 'data',
							data: JSON.parse(devalue.stringify({ who: 'alice', secret: 's' })),
							uses: {}
						}
					]
				})}\n`
			)
	};
	return with_request_store({ event, state: {} } as never, async () => {
		const res = await handle()({ event, resolve: async () => new Response('page') } as never);
		return res.text();
	});
}

afterEach(() => {
	reset_page_lookups();
	set_reads_page(true);
	set_page_keys(null);
});

describe('a held region the islands endpoint renders, whose own island reads page.data', () => {
	it('carries the looked-up keys its island reads when it wakes, and no other', async () => {
		set_page_keys(['who']);
		const html = await fetch_region(mint_server_region(WHO, {}, 0, true));
		expect(html).toContain('<p>alice</p>');
		expect(html).toContain(`${FACTS}[{"who":1},"alice"]</script>`);
		expect(html).not.toContain('secret');
	});

	it('carries none when it never wakes: only its server render read the page', async () => {
		set_page_keys(['who']);
		const html = await fetch_region(mint_server_region(WHO, {}, 0, false));
		expect(html).toContain('<p>alice</p>');
		expect(html).not.toContain(FACTS);
	});
});

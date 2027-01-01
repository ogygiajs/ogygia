// A HOLE'S CAPABILITY CARRIES `seen` (flags spec §2.6, C9): the names of the varies its page had
// read by the mint, when the page read a keyed vary and an owner keeps views. Signed with the rest;
// its hole's view leaves those varies out, so a name the document counted is not counted again.
// Otherwise the capability's bytes are what they were. A public hole's stranger render is a
// stranger's chain, rooted at the visitor's request (C12).
import { expect, it, vi } from 'vitest';
import type { View } from '../src/plugin/vary.ts';

vi.mock('$app/env', () => ({ building: false, browser: false, dev: false, version: 'test' }));
vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/rate-limit', () => ({ rate_limit: { max: 0, windowMs: 60_000 } }));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
const ID = 'abcdef012345';
let hole_request: Request | null = null;
const Comp = ($$renderer: { push(s: string): void }) => {
	if (hole_request) {
		app_vary(hole_request, 'f:hero', 'bold');
		app_vary(hole_request, 'f:cta', 'go');
	}
	$$renderer.push('<p>hole</p>');
};
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: { [ID]: async () => ({ default: Comp }) } }),
	region_url: { [ID]: '/x.js' },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: null,
	route_page_nodes: null
}));

const { handle } = await import('../src/hooks.ts');
const { mint_server_region } = await import('../src/server/region-endpoint.ts');
const { set_current_request } = await import('../src/plugin/facts.ts');
const { ownerHandle } = await import('../src/plugin/owners.ts');
const { app_vary, request_origin } = await import('../src/server/request-model.ts');
const { hole_view } = await import('../src/server/hole-view.ts');

function event(url: URL) {
	return {
		url,
		request: new Request(url),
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
const resolve = async () => new Response('page');

const told: { view: View; varies: string[] }[] = [];
const owner = ownerHandle({
	prefix: 'f:',
	recompute: () => 'x',
	viewed: (view, varies) => void told.push({ view, varies: [...varies.keys()] })
});

/** A hole minted while `page` renders. */
function minted_on(page: Request): URL {
	set_current_request(() => page);
	try {
		return new URL(mint_server_region(ID, { n: 1 }), 'https://app.test');
	} finally {
		set_current_request(() => undefined);
	}
}

it('a hole minted on a page that read no keyed vary carries the capability it did before', () => {
	handle({ vary: { owners: [owner] } });
	const page = new Request('https://app.test/p');
	app_vary(page, 'cookie:session');
	expect(minted_on(page).searchParams.has('seen')).toBe(false);
	handle();
	const keyed = new Request('https://app.test/p');
	app_vary(keyed, 'f:hero', 'bold');
	expect(minted_on(keyed).searchParams.has('seen')).toBe(false);
});

it('a hole minted after a keyed read carries seen, signed, and its view leaves those varies out', async () => {
	const h = handle({ vary: { owners: [owner] } });
	const page = new Request('https://app.test/p');
	app_vary(page, 'f:hero', 'bold');
	const u = minted_on(page);
	expect(u.searchParams.get('seen')).toBe('f:hero');
	const tampered = new URL(u);
	tampered.searchParams.set('seen', 'f:hero\nf:cta');
	expect((await h({ event: event(tampered), resolve } as never)).status).toBe(403);
	const ev = event(u);
	hole_request = ev.request;
	const res = await h({ event: ev, resolve } as never);
	expect(res.status).toBe(200);
	await res.text();
	hole_request = null;
	expect(told.at(-1)).toMatchObject({ view: { kind: 'hole' }, varies: ['f:cta'] });
});

it("a public hole's stranger render is a stranger's chain, rooted at the visitor's request", () => {
	const visitor = event(new URL('https://app.test/__ogygia__?id=x'));
	const stranger = hole_view(true, visitor as never).event.request;
	expect(stranger).not.toBe(visitor.request);
	const origin = request_origin(stranger);
	expect(origin.kind).toBe('stranger');
	expect(origin.root).toBe(visitor.request);
});

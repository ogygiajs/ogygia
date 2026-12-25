// A public hole (`sMaxAge`) may be kept by a CDN and served to anyone, so core renders it as a
// stranger: a request with none of the visitor's cookies. Flags read in that render must not see
// them either, through core's real islands endpoint.
import { afterEach, expect, test, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { handle } from '@ogygia/core/server';
import { defineAdapter, defineFlags } from '../src/index.ts';
import { instance_of } from '../src/instance.ts';
import { testRequest } from '../src/testing.ts';

// (core's own source, by a path the test typecheck does not follow: it needs core's build types)
const { CORE } = vi.hoisted(() => ({
	CORE: new URL('../../core/src/server', import.meta.url).pathname
}));
vi.mock('ogygia:server/sign', () => import(`${CORE}/hmac.ts`));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/session-cookie', () => ({ session_cookie: 'session' }));
vi.mock('ogygia:server/server-plugins', () => ({ plugins: [], plugin_count: 0, measures: 0 }));

const { HOLE, hole } = vi.hoisted(() => ({
	HOLE: 'abcdef0123f1',
	hole: { render: (_event: unknown): void => {} }
}));

vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({
		regions: {
			[HOLE]: async () => {
				const { get_request_event } = (await import('ogygia:server' as string)) as {
					get_request_event: () => unknown;
				};
				return {
					default: ($$renderer: { push(s: string): void }) => {
						hole.render(get_request_event());
						$$renderer.push('<p>banner</p>');
					}
				};
			}
		}
	}),
	region_url: { [HOLE]: `/${HOLE}.js` },
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: {},
	route_page_nodes: null
}));

const { with_request_store } = (await import('@sveltejs/kit/internal/server' as string)) as {
	with_request_store: <T>(store: unknown, fn: () => T) => T;
};
const { mint_server_region } = (await import(`${CORE}/region-endpoint.ts`)) as {
	mint_server_region: (
		id: string,
		props: object,
		ttl: number,
		wakes: boolean,
		smax: number
	) => string;
};

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
});

test("an adapter reading cookies or its event in a public hole's render sees none of the visitor's", async () => {
	vi.stubEnv('OGYGIA_SECRET', 'a-stable-secret-for-this-deploy-0001');
	const seen: (string | undefined)[] = [];
	const headers: (string | null)[] = [];
	const consent = defineAdapter({
		name: 'consent',
		cookies: ['consent-cookie'],
		decide: {
			local: true,
			needs: 'none',
			run: (queries, _ctx, io) =>
				Object.fromEntries(
					queries.map((q) => {
						const c = io.cookie('consent-cookie');
						seen.push(c);
						headers.push(io.event.request.headers.get('cookie'));
						return [q.name, c === 'yes' ? 'treat' : 'control'];
					})
				)
		}
	});
	const flags = defineFlags({ id: 'public-hole', adapters: [consent] });
	instance_of(flags).set_members_loader(async () => ({ modules: {} }));
	const banner = flags.flag('banner', { control: 100, treat: 0 });
	let read: Promise<{ banner: string }> | undefined;
	hole.render = (event) => {
		read = flags.read(event as RequestEvent, { banner });
	};

	const endpoint = mint_server_region(HOLE, {}, 60, false, 300);
	const request = new Request(new URL(endpoint, 'https://app.test'), {
		headers: {
			'sec-fetch-site': 'same-origin',
			cookie: 'consent-cookie=yes; og-vid=browser-public-0001'
		}
	});
	const jar: Record<string, string> = { 'consent-cookie': 'yes', 'og-vid': 'browser-public-0001' };
	const event = {
		url: new URL(request.url),
		request,
		getClientAddress: () => '198.51.100.4',
		cookies: { get: (n: string) => jar[n], getAll: () => [] },
		locals: {},
		route: { id: null },
		params: {},
		isDataRequest: false,
		isRemoteRequest: false,
		setHeaders() {},
		platform: undefined,
		fetch
	};
	const got = await with_request_store({ event, state: {} } as never, async () => {
		const res = await handle({ vary: { owners: [flags.owner] } })({
			event,
			resolve: async () => new Response('page')
		} as never);
		const decided = await read!;
		await res.text();
		return decided;
	});
	expect({ seen, headers }).toEqual({ seen: [undefined], headers: [null] });
	expect(got.banner).toBe('control');
});

test("a stranger test request reads the way core's public hole does: no visitor cookie", async () => {
	const seen: (string | undefined)[] = [];
	const consent = defineAdapter({
		name: 'consent',
		cookies: ['consent-cookie'],
		decide: {
			local: true,
			needs: 'none',
			run: (queries, _ctx, io) =>
				Object.fromEntries(
					queries.map((q) => {
						seen.push(io.cookie('consent-cookie'));
						return [q.name, 'control'];
					})
				)
		}
	});
	const flags = defineFlags({ id: 'public-hole-test', adapters: [consent] });
	const banner = flags.flag('banner', { control: 100, treat: 0 });
	const t = testRequest(flags, {
		browser: 'browser-public-0002',
		cookies: { 'consent-cookie': 'yes' },
		stranger: true
	});
	await flags.read(t.event, { banner });
	expect(seen).toEqual([undefined]);
	expect(t.event.cookies.get('consent-cookie')).toBeUndefined();
});

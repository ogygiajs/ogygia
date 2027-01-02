import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync } from 'node:crypto';
import type { RequestEvent } from '@sveltejs/kit';
import { startPlugin } from '@ogygia/core/plugin/testing';
import { routes } from '@ogygia/router';
import {
	app as kit_app,
	html_page,
	type FakeEvent,
	type Render
} from '../../postrender/test/harness.ts';
import { postrender } from '../../postrender/src/postrender.ts';
import { memory } from '../../postrender/src/backends/memory.ts';
import { federate } from '../src/federate.ts';
import { mount } from '../src/mount.ts';
import type { Peer } from '../src/types.ts';
import { set_federation } from '../src/registry.ts';
import { reset_deploy_thaw_for_tests, serve_federation } from '../src/serve.ts';
import { sign_headers, THAW_PATH } from '../src/wire.ts';
import fed_server from '../src/server.ts';

startPlugin(fed_server, { name: '@ogygia/federation' });

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const cms_pub = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const cms_priv = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');

type Tags = string[] | 'all';
type Event = Parameters<ReturnType<typeof mount.kit>['load']>[0];

let notices = 0;
async function thaw_from_cms(tags: Tags): Promise<void> {
	const url = new URL(THAW_PATH, 'https://app.test');
	const bytes = new TextEncoder().encode(JSON.stringify({ id: `n${++notices}`, hop: 0, tags }));
	const body = bytes.buffer as ArrayBuffer;
	const headers = sign_headers(cms_priv, 'POST', url, body);
	const request = new Request(url, { method: 'POST', headers, body });
	const answer = await serve_federation({ url, request } as unknown as RequestEvent);
	expect(answer!.status).toBe(200);
}

const SOURCE = 's:post:1';
const PATH = '/cms/p';
const RETURNING_VISITOR = { cookie: `og-vid=${'a'.repeat(32)}` };
function upstream(answer: () => Response | Promise<Response>): void {
	vi.stubGlobal('fetch', async (url: URL) =>
		String(url).startsWith('http://cms.test/og/fragment/') ? answer() : new Response('{}')
	);
}
const fragment = (body: string) =>
	Response.json({
		status: 200,
		title: 't',
		css: [],
		body,
		html: body,
		path: PATH,
		sources: [SOURCE]
	});

function shell(page: (cms: Peer) => Render, peer: { cache?: { ttl: number } } = {}) {
	const { cms } = federate({
		name: 'shell',
		audience: 'app.test',
		peers: { cms: { origin: 'http://cms.test', key: cms_pub, ...peer } }
	});
	const backend = memory({ maxBytes: 1 << 20 });
	let puts = 0;
	const put: typeof backend.put = async (...args) => {
		const kept = await backend.put(...args);
		puts++;
		return kept;
	};
	const app = kit_app({ postrender: postrender({ backend: { ...backend, put } }) }, page(cms));
	return {
		visit: async (path = PATH) => (await app.serve(path, { headers: RETURNING_VISITOR })).body,
		stored: (pages: number) => vi.waitFor(() => expect(puts).toBe(pages))
	};
}

const table =
	(opts?: { stream: true }) =>
	(cms: Peer): Render => {
		const router = routes({ '/cms/[...rest]': mount(cms, opts) });
		return async (event) => (await router.fetch(event.request, event as never))!;
	};
const own_page =
	(read: (cms: Peer, event: FakeEvent) => Promise<string>) =>
	(cms: Peer): Render =>
	async (event) =>
		html_page(await read(cms, event));

const PAGES: Record<string, (cms: Peer) => Render> = {
	'mount()': table(),
	'mount({ stream: true })': table({ stream: true }),
	'mount.kit()': own_page(async (cms, event) => {
		const { doc } = await mount
			.kit(cms)
			.load({ ...event, params: { rest: 'p' } } as unknown as Event);
		return doc.body;
	}),
	'peer.doc()': own_page(async (cms, event) => (await cms.doc(event.request, '/p', '')).body),
	'peer.doc() with no request given': own_page(
		async (cms) => (await cms.doc(undefined, '/p', '')).body
	),
	'peer.widgetDoc()': own_page(
		async (cms, event) => (await cms.widgetDoc(event.request, 'card')).html
	),
	'peer.page()': own_page(async (cms) => ((await cms.page('/p')) as { html?: string }).html ?? ''),
	'peer.widget()': own_page(
		async (cms) => ((await cms.widget('card')) as { html?: string }).html ?? ''
	)
};

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	set_federation(null);
	reset_deploy_thaw_for_tests();
});

describe('a stored page that holds a peer’s fragment leaves the store when the peer says so', () => {
	for (const [name, page] of Object.entries(PAGES)) {
		const widget = name.includes('widget');
		const said: [string, Tags][] = [
			['publishes a source it read', [SOURCE]],
			['deploys', 'all'],
			...(widget ? [] : ([['publishes its path', [`p:${PATH}`]]] as [string, Tags][]))
		];
		for (const [what, tags] of said)
			it(`${name}: when the peer ${what}`, async () => {
				let copy = 0;
				upstream(() => fragment(`copy ${++copy}`));
				const { visit, stored } = shell(page);
				expect(await visit()).toContain('copy 1');
				await stored(1);
				expect(await visit()).toContain('copy 1');
				expect(copy).toBe(1);

				await thaw_from_cms(tags);
				expect(await visit()).toContain('copy 2');
			});

		it(`${name}: a thaw of something it did not read leaves it stored`, async () => {
			let copy = 0;
			upstream(() => fragment(`copy ${++copy}`));
			const { visit, stored } = shell(page);
			await visit();
			await stored(1);
			await thaw_from_cms(['s:post:2', 'p:/cms/other']);
			expect(await visit()).toContain('copy 1');
			expect(copy).toBe(1);
		});
	}
});

describe('a stored page made from a document the peer cache already held', () => {
	it('leaves the store too when the peer publishes', async () => {
		let copy = 0;
		upstream(() => fragment(`copy ${++copy}`));
		const { visit, stored } = shell(PAGES['peer.doc()'], { cache: { ttl: 60_000 } });
		expect(await visit()).toContain('copy 1');
		expect(await visit('/other')).toContain('copy 1');
		await stored(2);
		expect(copy).toBe(1);

		await thaw_from_cms([SOURCE]);
		expect(await visit('/other')).toContain('copy 2');
	});
});

describe('a stored page whose peer did not answer leaves the store when the peer deploys', () => {
	for (const name of ['mount({ stream: true })', 'peer.widget()'])
		it(name, async () => {
			vi.spyOn(console, 'warn').mockImplementation(() => {});
			let up = false;
			upstream(() => (up ? fragment('answered now') : new Response('down', { status: 503 })));
			const { visit, stored } = shell(PAGES[name]);
			expect(await visit()).toContain('temporarily unavailable');
			await stored(1);
			up = true;
			expect(await visit()).toContain('temporarily unavailable');

			await thaw_from_cms('all');
			expect(await visit()).toContain('answered now');
		});
});

describe('an exposed page that mounts another peer', () => {
	for (const stream of [false, true])
		it(`names that peer’s tags and reads in its own fragment (${stream ? 'streamed' : 'whole'})`, async () => {
			vi.stubGlobal('fetch', async () =>
				Response.json({
					status: 200,
					title: 't',
					css: [],
					body: 'leaf',
					path: PATH,
					sources: [SOURCE],
					reads: { 'cookie:sid': null }
				})
			);
			const { cms } = federate({
				name: 'mid',
				open: true,
				peers: { cms: { origin: 'http://cms.test' } }
			});
			federate({
				name: 'mid',
				open: true,
				peers: { cms: { origin: 'http://cms.test' } },
				expose: routes({ '/cms/[...rest]': stream ? mount(cms, { stream: true }) : mount(cms) })
			});
			const url = new URL('https://app.test/og/fragment/page?path=/cms/p');
			const app = kit_app({}, async (event) => (await serve_federation(event as never))!);
			const doc = JSON.parse((await app.serve(url.pathname + url.search)).body) as {
				body: string;
				sources: string[];
				reads: Record<string, string | null>;
			};
			expect(doc.body).toContain('leaf');
			expect(doc.sources).toEqual(
				expect.arrayContaining(['a:cms', `p:cms:${PATH}`, `r:cms:${SOURCE}`])
			);
			expect(doc.reads).toMatchObject({ 'cookie:sid': null });
		});
});

// The empty-region style (src/empty-region-style.ts) under a page's CSP: the handle and document()
// add its hash where a policy would block an inline style, in a header and in a <meta> policy.
import { afterEach, describe, expect, it } from 'vitest';
import { getRequestEvent, with_request_store } from '@sveltejs/kit/internal/server';
import { set_request_event_stub } from './_stubs/server.request-event.ts';
import { EMPTY_REGION_SOURCE } from '../src/server/early-holes-csp.ts';
import { EMPTY_REGION_STYLE_TAG } from '../src/empty-region-style.ts';
import { document } from '../src/document.ts';
import { region } from '../src/region.ts';
import Tiny from './_fixtures/Tiny.svelte';

const { handle } = await import('../src/hooks.ts');
const { record_page } = await import('../src/page-seed-registry.ts');

const event_for = (u: URL) =>
	({
		url: u,
		request: new Request(u),
		getClientAddress: () => '203.0.113.7',
		cookies: { get: () => undefined },
		route: { id: null },
		params: {},
		isDataRequest: false,
		setHeaders() {},
		platform: undefined,
		locals: {}
	}) as never as { request: Request; url: URL };

afterEach(() => set_request_event_stub(null));

async function through_handle(
	page_html: string,
	policy: string | null
): Promise<{ html: string; csp: string | null }> {
	set_request_event_stub(() => getRequestEvent());
	const event = event_for(new URL('https://app.test/p'));
	let html = '';
	let response!: Response;
	await with_request_store({ event, state: {} } as never, async () => {
		response = await handle()({
			event: event as never,
			resolve: (ev, opts) =>
				with_request_store(null, async () => {
					with_request_store({ event: { ...ev }, state: {} } as never, () => {
						record_page({ data: {} }, false);
					});
					html =
						(await opts!.transformPageChunk!({
							html: page_html,
							done: true
						})) ?? '';
					const headers: Record<string, string> = {
						'content-type': 'text/html'
					};
					if (policy) headers['content-security-policy'] = policy;
					return new Response(html, { headers });
				})
		});
	});
	return { html, csp: response.headers.get('content-security-policy') };
}

const PAGE = (head = '') =>
	`<!doctype html><html><head>${head}<title>t</title></head><body><p>page</p></body></html>`;
const META = `<meta http-equiv="content-security-policy" content="style-src 'self'">`;
const META_WITH_HASH = `<meta http-equiv="content-security-policy" content="style-src 'self' ${EMPTY_REGION_SOURCE.hash}">`;

describe('the handle', () => {
	it("adds the empty-region style's hash to a style-src header policy", async () => {
		const { html, csp } = await through_handle(PAGE(), "style-src 'self'");
		expect(html).toContain(EMPTY_REGION_STYLE_TAG);
		expect(csp).toBe(`style-src 'self' ${EMPTY_REGION_SOURCE.hash}`);
	});

	it("adds the empty-region style's hash to a style-src meta policy", async () => {
		const { html } = await through_handle(PAGE(META), null);
		expect(html).toContain(EMPTY_REGION_STYLE_TAG);
		expect(html).toContain(META_WITH_HASH);
	});
});

describe('document()', () => {
	it("adds the empty-region style's hash to a style-src header policy", async () => {
		const res = await document(region(Tiny as never, { n: 1 } as never), {
			headers: { 'content-security-policy': "style-src 'self'" }
		});
		expect(await res.text()).toContain(EMPTY_REGION_STYLE_TAG);
		expect(res.headers.get('content-security-policy')).toBe(
			`style-src 'self' ${EMPTY_REGION_SOURCE.hash}`
		);
	});

	it("adds the empty-region style's hash to a style-src meta policy", async () => {
		const res = await document(region(Tiny as never, { n: 1 } as never), {
			head: META
		});
		const html = await res.text();
		expect(html).toContain(EMPTY_REGION_STYLE_TAG);
		expect(html).toContain(META_WITH_HASH);
	});
});

describe('a response with no CSP at all', () => {
	it('gets no CSP header from the handle or document(), and its head no policy meta', async () => {
		const { html, csp } = await through_handle(PAGE(), null);
		expect(csp).toBe(null);
		expect(html).not.toContain('http-equiv');
		const res = await document(region(Tiny as never, { n: 1 } as never));
		expect(res.headers.get('content-security-policy')).toBe(null);
		expect(res.headers.get('content-security-policy-report-only')).toBe(null);
		expect(await res.text()).not.toContain('http-equiv');
	});
});

describe('a report-only policy', () => {
	it('gets the hash beside an enforced one, each in its own header', async () => {
		const res = await document(region(Tiny as never, { n: 1 } as never), {
			headers: {
				'content-security-policy': "style-src 'self'",
				'content-security-policy-report-only': "default-src 'self'"
			}
		});
		expect(res.headers.get('content-security-policy')).toBe(
			`style-src 'self' ${EMPTY_REGION_SOURCE.hash}`
		);
		expect(res.headers.get('content-security-policy-report-only')).toBe(
			`default-src 'self' ${EMPTY_REGION_SOURCE.hash}`
		);
	});
});

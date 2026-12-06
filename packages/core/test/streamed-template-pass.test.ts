// A streamed page whose `<template>` opens in one chunk and holds a `</body>` in the next: the app's
// html pass (a plugin's `pass`) is told where the body ends per chunk from the templates the earlier
// chunks left open, so what it puts before the body's end lands after the template (#2548).
import { expect, it, vi } from 'vitest';
import type { HtmlPass } from '../src/plugin/index.ts';

const seen: boolean[] = [];
const pass: HtmlPass = {
	document: async (html, page) => {
		seen.push(page.body);
		return { html, head: '', body: page.body ? '<script data-pass-body></script>' : '' };
	},
	region: async (html) => html
};

vi.mock('ogygia:server/sign', () => import('../src/server/hmac.ts'));
vi.mock('ogygia:server/rate-limit', () => ({ rate_limit: { max: 0, windowMs: 60_000 } }));
vi.mock('ogygia:server/server-plugins', () => ({
	plugins: [{ name: 'pass', options: undefined, server: { pass: () => pass } }],
	plugin_count: 1,
	measures: 0
}));
vi.mock('ogygia:server/route-config', () => ({ route_config: {} }));
vi.mock('ogygia:server/devtools-boot-url', () => ({ devtools_boot_url: '' }));
vi.mock('ogygia:server/server-manifest', () => ({
	load_server_regions: async () => ({ regions: {} }),
	region_url: {},
	region_name: {},
	region_render: {},
	render_region: {},
	region_reads_page_data: null,
	route_page_nodes: null
}));

const { handle } = await import('../src/hooks.ts');
const { with_request_store } = await import('@sveltejs/kit/internal/server');

it('a pass told of each chunk’s body end puts its body script after a template an earlier chunk opened (#2548)', async () => {
	const url = new URL('https://app.test/p');
	const event = {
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
	const chunks = [
		'<!doctype html><html><head></head><body><div><template>',
		'</body></template><demo-card>a</demo-card></div>',
		'</body></html>'
	];
	let html = '';
	await with_request_store({ event, state: {} } as never, () =>
		handle()({
			event: event as never,
			resolve: async (_ev, opts) => {
				for (let i = 0; i < chunks.length; i++)
					html +=
						(await opts!.transformPageChunk!({ html: chunks[i], done: i === chunks.length - 1 })) ??
						'';
				return new Response(html, { headers: { 'content-type': 'text/html' } });
			}
		})
	);
	expect(seen).toEqual([false, false, true]);
	const at = html.indexOf('<script data-pass-body>');
	expect(at).toBeGreaterThan(html.indexOf('</template>'));
	expect(at).toBeLessThan(html.lastIndexOf('</body>'));
});

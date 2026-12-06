// A streamed page whose `<template>` opens in one chunk and holds a `</body>` in the next: the app's
// html pass (a plugin's `pass`) is told where the body ends per chunk from the templates the earlier
// chunks left open, so what it puts before the body's end lands after the template (#2548).
import { expect, it, vi } from 'vitest';
import type { HtmlPass } from '../src/plugin/index.ts';

const seen: boolean[] = [];
let edit = (html: string): string => html;
const pass: HtmlPass = {
	document: async (html, page) => {
		seen.push(page.body);
		return {
			html: edit(html),
			head: '',
			body: page.body ? '<script data-pass-body></script>' : ''
		};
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
const { record_ctx } = await import('../src/context-registry.ts');
const { record_page } = await import('../src/page-seed-registry.ts');

async function serve(chunks: string[], seeds: boolean): Promise<string> {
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
	let html = '';
	await with_request_store({ event, state: {} } as never, () =>
		handle()({
			event: event as never,
			resolve: async (ev, opts) => {
				if (seeds)
					with_request_store({ event: { ...ev }, state: {} } as never, () => {
						record_page({ data: {} }, false);
						record_ctx('theme', 'dark');
					});
				for (let i = 0; i < chunks.length; i++)
					html +=
						(await opts!.transformPageChunk!({ html: chunks[i], done: i === chunks.length - 1 })) ??
						'';
				return new Response(html, { headers: { 'content-type': 'text/html' } });
			}
		})
	);
	return html;
}

const CUT_IN_TEMPLATE = [
	'<!doctype html><html><head></head><body><div><template>',
	'</body></template><demo-card>a</demo-card></div>',
	'</body></html>'
];

it('a pass told of each chunk’s body end puts its body script after a template an earlier chunk opened (#2548)', async () => {
	seen.length = 0;
	edit = (html) => html;
	const html = await serve(CUT_IN_TEMPLATE, false);
	expect(seen).toEqual([false, false, true]);
	const at = html.indexOf('<script data-pass-body>');
	expect(at).toBeGreaterThan(html.indexOf('</template>'));
	expect(at).toBeLessThan(html.lastIndexOf('</body>'));
});

it('a pass that lengthens its chunk has the body script and the page seed put at the body end of what it returned, read with the templates earlier chunks left open (#2548)', async () => {
	edit = (html) => html.replace('<div>', `<div><i>${'x'.repeat(40)}</i>`);
	const one = await serve(
		['<!doctype html><html><head></head><body><div><p>a</p></div></body></html>'],
		false
	);
	expect(one).toContain('</div><script data-pass-body></script></body></html>');
	edit = (html) => html.replace('</template>', '<i>pad</i></template>');
	const cut = await serve(CUT_IN_TEMPLATE, true);
	const seed = cut.indexOf('data-ogygia-provide-page');
	expect(seed).toBeGreaterThan(cut.indexOf('</template>'));
	expect(seed).toBeLessThan(cut.lastIndexOf('</body>'));
});

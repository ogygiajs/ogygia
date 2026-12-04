/**
 * THE PAGE OF A CACHED HOLE IS ITS IDENTITY, NOT THE VISITOR'S (#1031). A hole finds the page it
 * renders for from its request's Referer (server/render-page.ts `page_url_of`). That look-up is
 * ogygia's own, and the page is in the render cache key: it is not a read about the visitor. A
 * render's own read of the Referer still is, and a render that sees its page while keyed without
 * one is not kept for other pages.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as devalue from 'devalue';
import type { RequestEvent } from '@sveltejs/kit';
import { observe_reads, ReadSet, UNNAMED_FACTS, UNNAMED_READ } from '../src/plugin/reads.ts';
import { configure_islands_endpoint } from '../src/server/endpoint.ts';
import {
	cached_render,
	render_cache_clear,
	render_cache_get,
	render_cache_key
} from '../src/server/render-cache.ts';
import {
	configure_render_page,
	page_url_of,
	prepare_render_page,
	render_page,
	note_render_page_ask,
	render_page_facts_script,
	render_page_facts_tag,
	render_page_version,
	reset_page_lookups
} from '../src/server/render-page.ts';
import { trace_reads } from '../src/server/read-trace.ts';

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

/** An anonymous visitor's hole request, asked from `page`, its personal reads observed. */
function hole_request(
	page: string,
	fetch: () => Promise<Response> = async () =>
		new Response(kit_data({ title: 'T' }), {
			headers: { 'content-type': 'text/sveltekit-data' }
		})
): RequestEvent {
	const url = 'https://a.test/__ogygia__?id=1';
	const event = {
		url: new URL(url),
		request: new Request(url, { headers: { referer: page } }),
		params: {},
		route: { id: null },
		isRemoteRequest: false,
		locals: {},
		fetch: fetch as RequestEvent['fetch'],
		cookies: { get: () => undefined, getAll: () => [] }
	} as unknown as RequestEvent;
	observe_reads(event, new ReadSet());
	return event;
}

beforeEach(() => {
	render_cache_clear();
	configure_islands_endpoint(undefined);
	configure_render_page({ warn: null, nodes: null });
});

afterEach(() => {
	reset_page_lookups();
	vi.restoreAllMocks();
});

describe('a cached hole render and the page it renders for (#1031)', () => {
	it('is kept when it reads page.data and its key names the page and the facts its lookup gave', async () => {
		const event = hole_request('https://a.test/p');
		await prepare_render_page(event, undefined, true);
		const facts = render_page_facts_tag(event);
		const key = render_cache_key('h1', 'p', '', page_url_of(event).href, false, facts);
		const html = await cached_render(
			async () => {
				const page = render_page(undefined, event)!;
				return `<p>${(page.data as { title: string }).title} ${page.url?.pathname}</p>`;
			},
			{ key, ttl: 60 }
		);
		expect(html).toBe('<p>T /p</p>');
		expect(render_cache_get(key)).toBe('<p>T /p</p>');
	});

	it('is not kept when it reads looked-up page.data and its key names the page alone: the facts were made with the visitor’s inputs', async () => {
		const event = hole_request('https://a.test/p');
		const key = render_cache_key('h4', 'p', '', page_url_of(event).href);
		await cached_render(
			async () => {
				await prepare_render_page(event, undefined, true);
				return String((render_page(undefined, event)!.data as { title: string }).title);
			},
			{ key, ttl: 60 }
		);
		expect(render_cache_get(key)).toBe(null);
	});

	it('is not kept when it reads the empty page a failed lookup left', async () => {
		const event = hole_request(
			'https://a.test/p',
			async () => new Response('down', { status: 503 })
		);
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		await prepare_render_page(event, undefined, true);
		expect(render_page_facts_tag(event)).toBe(UNNAMED_FACTS);
		const key = render_cache_key('h5', 'p', '', page_url_of(event).href, false, UNNAMED_FACTS);
		await cached_render(async () => JSON.stringify(render_page(undefined, event)!.data), {
			key,
			ttl: 60
		});
		expect(render_cache_get(key)).toBe(null);
	});

	it('reading two different looked-up facts in one render names neither: it is never kept', () => {
		const reads = new ReadSet();
		const a = { tag: 'a' };
		reads.page(a);
		expect(reads.pageFacts).toBe(a);
		reads.page(a);
		expect(reads.pageFacts).toBe(a);
		reads.page({ tag: 'b' });
		expect(reads.pageFacts).toBe(UNNAMED_READ);
		reads.page(a);
		expect(reads.pageFacts).toBe(UNNAMED_READ);
	});

	it('reads the looked-up facts when its answer carries them, or a hole it mints names them in its version, without touching page.data', async () => {
		const event = hole_request('https://a.test/p');
		await prepare_render_page(event, undefined, true);
		const tag = render_page_facts_tag(event);
		expect(tag).toMatch(/^[0-9a-f]{64}$/);
		const tail = trace_reads(() => {
			note_render_page_ask(event, ['title']);
			return render_page_facts_script(event, undefined);
		});
		expect(tail.value).toContain('"T"');
		expect(tail.reads.pageFacts?.tag).toBe(tag);
		const version = trace_reads(() => render_page_version(event, undefined));
		expect(version.value).not.toBe('');
		expect(version.reads.pageFacts).toBe(tail.reads.pageFacts);
	});

	it('is not kept when the render reads the Referer itself', async () => {
		const event = hole_request('https://a.test/p');
		const key = render_cache_key('h2', 'p', '', page_url_of(event).href);
		await cached_render(async () => event.request.headers.get('referer') ?? '', { key, ttl: 60 });
		expect(render_cache_get(key)).toBe(null);
	});

	it('is not kept when it sees its page while keyed without one', async () => {
		const event = hole_request('https://a.test/p');
		const key = render_cache_key('h3', 'p', '', null);
		await cached_render(async () => String(render_page(undefined, event)!.url?.pathname), {
			key,
			ttl: 60
		});
		expect(render_cache_get(key)).toBe(null);
	});
});

/**
 * A PAGE LOOKUP IS BOUNDED (#2371). A render for a page waits for its page's facts, looked up
 * through Kit's data request, which runs the page's whole server load. An upstream that hangs or a
 * burst of region requests must not hold every hole request open, nor start a page load per request
 * at once: a lookup ends by its deadline, only a few run at once per process, and a failed one is
 * said in production too.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as devalue from 'devalue';
import type { RequestEvent } from '@sveltejs/kit';

import {
	prepare_render_page,
	render_page,
	PAGE_LOOKUPS_AT_ONCE
} from '../src/server/render-page.ts';
import { configure_islands_endpoint } from '../src/server/endpoint.ts';
import { end_request_scope, request_scope } from '../src/plugin/request-scope.ts';

configure_islands_endpoint(undefined);
const DEADLINE_MS = 5_000;

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

let n = 0;
function hole_request(fetch: RequestEvent['fetch'], page = 'https://a.test/landing'): RequestEvent {
	const url = `https://a.test/__ogygia__?r=${n++}`;
	return {
		url: new URL(url),
		request: new Request(url, { headers: { referer: page } }),
		params: {},
		route: { id: null },
		fetch,
		cookies: { get: () => undefined }
	} as unknown as RequestEvent;
}

const said_for = (said: { mock: { calls: unknown[][] } }, path: string) =>
	said.mock.calls.some((call) => {
		const text = call.join(' ');
		return text.includes('outside_page_data_unavailable') && text.includes(path);
	});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('a page lookup', () => {
	it('whose data request never answers ends at its deadline, renders an empty page and is said in production', async () => {
		vi.useFakeTimers();
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let aborted = false;
		const event = hole_request(((_: string, init?: RequestInit) => {
			init?.signal?.addEventListener('abort', () => (aborted = true));
			return new Promise<Response>(() => {});
		}) as RequestEvent['fetch']);
		let ready = false;
		void Promise.resolve(prepare_render_page(event, undefined, true)).then(() => (ready = true));
		await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
		expect(ready).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(ready).toBe(true);
		expect(aborted).toBe(true);
		expect(render_page(undefined, event)!.data).toEqual({});
		expect(said.mock.calls.flat().join('\n')).toContain('outside_page_data_unavailable');
	});

	it('whose request ends stops its data request and settles at once', async () => {
		let aborted = false;
		const event = hole_request(((_: string, init?: RequestInit) => {
			return new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => {
					aborted = true;
					reject(init.signal!.reason);
				});
			});
		}) as RequestEvent['fetch']);
		const looking = Promise.resolve(prepare_render_page(event, undefined, true));
		await new Promise((r) => setTimeout(r, 0));
		end_request_scope(request_scope(event.request));
		await looking;
		expect(aborted).toBe(true);
	});

	it('that fails is said once per page until a lookup of that page works again', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const failing = (async () => new Response(null, { status: 503 })) as RequestEvent['fetch'];
		const working = (async () => new Response(kit_data({ ok: 1 }))) as RequestEvent['fetch'];
		const times = () =>
			said.mock.calls.flat().join('\n').split('outside_page_data_unavailable').length - 1;
		const look = (fetch: RequestEvent['fetch']) =>
			prepare_render_page(hole_request(fetch, 'https://a.test/streak'), undefined, true);
		await look(failing);
		await look(failing);
		expect(times()).toBe(1);
		await look(working);
		await look(failing);
		expect(times()).toBe(2);
	});

	it('on an upstream that hangs never runs more page loads than the cap: a given-up load keeps its place, and a lookup with every place given up misses at once, said', async () => {
		vi.useFakeTimers();
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let live = 0;
		let started = 0;
		const upstream: (() => void)[] = [];
		const fetch = ((_: string, init?: RequestInit) => {
			live++;
			started++;
			return new Promise<Response>((resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
				upstream.push(() => {
					live--;
					resolve(new Response(kit_data({ who: 'visitor' })));
				});
			});
		}) as RequestEvent['fetch'];
		for (let round = 0; round < 3; round++) {
			const looks = Array.from({ length: PAGE_LOOKUPS_AT_ONCE }, () =>
				Promise.resolve(prepare_render_page(hole_request(fetch), undefined, true))
			);
			await vi.advanceTimersByTimeAsync(DEADLINE_MS);
			await Promise.all(looks);
		}
		expect(live).toBe(PAGE_LOOKUPS_AT_ONCE);
		expect(started).toBe(PAGE_LOOKUPS_AT_ONCE);

		const late = hole_request(fetch, 'https://a.test/late');
		let settled = false;
		void Promise.resolve(prepare_render_page(late, undefined, true)).then(() => (settled = true));
		await vi.advanceTimersByTimeAsync(0);
		expect(settled).toBe(true);
		expect(started).toBe(PAGE_LOOKUPS_AT_ONCE);
		expect(render_page(undefined, late)!.data).toEqual({});
		expect(said_for(said, '/late')).toBe(true);

		while (upstream.length) upstream.shift()!();
		await vi.advanceTimersByTimeAsync(0);
		expect(live).toBe(0);
		const after = hole_request(fetch);
		const looking = Promise.resolve(prepare_render_page(after, undefined, true));
		await vi.advanceTimersByTimeAsync(0);
		upstream.shift()!();
		await looking;
		expect(render_page(undefined, after)!.data).toEqual({ who: 'visitor' });
	});

	it('behind a full set of running lookups waits its own deadline for a place, never starts a load, and is said', async () => {
		vi.useFakeTimers();
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const pages: string[] = [];
		const upstream: (() => void)[] = [];
		const fetch = ((url: string) => {
			pages.push(url);
			return new Promise<Response>((resolve) => {
				upstream.push(() => resolve(new Response(kit_data({}))));
			});
		}) as RequestEvent['fetch'];
		const stuck = Array.from({ length: PAGE_LOOKUPS_AT_ONCE }, () =>
			Promise.resolve(prepare_render_page(hole_request(fetch), undefined, true))
		);
		await vi.advanceTimersByTimeAsync(1_000);
		const ninth = hole_request(fetch, 'https://a.test/ninth');
		let settled = false;
		void Promise.resolve(prepare_render_page(ninth, undefined, true)).then(() => (settled = true));
		await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(settled).toBe(true);
		expect(pages.some((p) => p.includes('/ninth'))).toBe(false);
		expect(render_page(undefined, ninth)!.data).toEqual({});
		expect(said_for(said, '/ninth')).toBe(true);
		while (upstream.length) upstream.shift()!();
		await Promise.all(stuck);
	});

	it('runs only a few at once per process: the rest wait their turn and each still answers', async () => {
		const total = 12;
		let running = 0;
		let most = 0;
		const gates: (() => void)[] = [];
		const fetch = (() => {
			running++;
			most = Math.max(most, running);
			return new Promise<Response>((resolve) => {
				gates.push(() => {
					running--;
					resolve(new Response(kit_data({ who: 'visitor' })));
				});
			});
		}) as RequestEvent['fetch'];
		const events = Array.from({ length: total }, () => hole_request(fetch));
		const all = Promise.all(
			events.map((e) => Promise.resolve(prepare_render_page(e, undefined, true)))
		);
		await new Promise((r) => setTimeout(r, 20));
		expect(running).toBe(PAGE_LOOKUPS_AT_ONCE);
		while (gates.length) {
			gates.shift()!();
			await new Promise((r) => setTimeout(r, 0));
		}
		await all;
		expect(most).toBe(PAGE_LOOKUPS_AT_ONCE);
		for (const e of events) expect(render_page(undefined, e)!.data).toEqual({ who: 'visitor' });
	});
});

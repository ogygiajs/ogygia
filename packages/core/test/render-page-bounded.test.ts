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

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
import { clock } from '@ogygia/machine';

import {
	prepare_render_page,
	render_page,
	PAGE_LOOKUPS_AT_ONCE,
	PAGE_LOOKUP_LINES_PER_WINDOW,
	PAGE_LOOKUP_LINES_WINDOW_MS,
	PAGE_LOOKUP_WRITE_OFF_MS,
	reset_page_lookups
} from '../src/server/render-page.ts';
import { configure_islands_endpoint } from '../src/server/endpoint.ts';
import * as page_facts from '../src/server/page-facts.ts';
import { end_request_scope, request_scope } from '../src/plugin/request-scope.ts';

configure_islands_endpoint(undefined);
const DEADLINE_MS = 5_000;
const WRITE_OFF_MS = PAGE_LOOKUP_WRITE_OFF_MS;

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

/** A fetch that answers as Kit's does for its own data request: ogygia's handle answers with
 *  `respond()`, and an abort rejects the fetch at once while `respond()` runs on. */
const kit_fetch = (respond: () => Promise<Response>) =>
	((_: string, init?: RequestInit) => {
		const answering = page_facts.answering_lookup(
			new Headers(init?.headers).get(page_facts.PAGE_LOOKUP_ID_HEADER),
			respond()
		);
		return new Promise<Response>((resolve, reject) => {
			init?.signal?.addEventListener(
				'abort',
				() => reject(new DOMException('The operation was aborted.', 'AbortError')),
				{ once: true }
			);
			void answering.then(resolve);
		});
	}) as RequestEvent['fetch'];

const said_for = (said: { mock: { calls: unknown[][] } }, path: string) =>
	said.mock.calls.some((call) => {
		const text = call.join(' ');
		return text.includes('outside_page_data_unavailable') && text.includes(path);
	});

afterEach(() => {
	reset_page_lookups();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('a page lookup', () => {
	it('whose data request never answers ends at its deadline, renders an empty page and is said in production', async () => {
		vi.useFakeTimers();
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let answer = () => {};
		const event = hole_request(
			(() =>
				new Promise<Response>((resolve) => {
					answer = () => resolve(new Response(kit_data({})));
				})) as RequestEvent['fetch']
		);
		let ready = false;
		void Promise.resolve(prepare_render_page(event, undefined, true)).then(() => (ready = true));
		await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1);
		expect(ready).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(ready).toBe(true);
		expect(render_page(undefined, event)!.data).toEqual({});
		expect(said.mock.calls.flat().join('\n')).toContain('outside_page_data_unavailable');
		answer();
		await vi.advanceTimersByTimeAsync(0);
	});

	it("marks its data request with the page-facts header set to exactly '1', as apps that skip work for a lookup compare it", async () => {
		let asked: Headers | undefined;
		const event = hole_request(((_: string, init?: RequestInit) => {
			asked = new Headers(init?.headers);
			return Promise.resolve(new Response(kit_data({})));
		}) as RequestEvent['fetch']);
		await prepare_render_page(event, undefined, true);
		expect(asked?.get(page_facts.PAGE_FACTS_HEADER)).toBe('1');
		expect(asked?.get(page_facts.PAGE_LOOKUP_ID_HEADER)).toMatch(/^[0-9a-f-]{36}$/);
	});

	it('whose request ends settles at once, without waiting for its page load, and aborts its data request', async () => {
		let answer: (() => void) | undefined;
		let signal: AbortSignal | undefined;
		const event = hole_request(((_: string, init?: RequestInit) => {
			signal = init?.signal ?? undefined;
			return new Promise<Response>((resolve) => {
				answer = () => resolve(new Response(kit_data({})));
			});
		}) as RequestEvent['fetch']);
		const looking = Promise.resolve(prepare_render_page(event, undefined, true));
		await vi.waitFor(() => expect(answer).toBeDefined());
		expect(signal?.aborted).toBe(false);
		end_request_scope(request_scope(event.request));
		await looking;
		expect(signal?.aborted).toBe(true);
		answer!();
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
		const fetch = kit_fetch(() => {
			live++;
			started++;
			return new Promise<Response>((resolve) => {
				upstream.push(() => {
					live--;
					resolve(new Response(kit_data({ who: 'visitor' })));
				});
			});
		});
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

	it('behind a full set of running lookups waits for a place until they all give up stuck, never starts a load, and is said', async () => {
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
		await vi.advanceTimersByTimeAsync(DEADLINE_MS - 1_000 - 1);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(settled).toBe(true);
		expect(pages.some((p) => p.includes('/ninth'))).toBe(false);
		expect(render_page(undefined, ninth)!.data).toEqual({});
		expect(said_for(said, '/ninth')).toBe(true);
		while (upstream.length) upstream.shift()!();
		await Promise.all(stuck);
	});

	it('already in line misses at once when every place becomes stuck, the same as a new one, and starts no load', async () => {
		vi.useFakeTimers();
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		let started = 0;
		const fetch = kit_fetch(() => {
			started++;
			return new Promise<Response>(() => {});
		});
		const running = Array.from({ length: PAGE_LOOKUPS_AT_ONCE }, () => hole_request(fetch));
		const looks = running.map((e) => Promise.resolve(prepare_render_page(e, undefined, true)));
		await vi.advanceTimersByTimeAsync(0);
		expect(started).toBe(PAGE_LOOKUPS_AT_ONCE);
		const waiting = hole_request(fetch, 'https://a.test/waiting');
		let settled = false;
		void Promise.resolve(prepare_render_page(waiting, undefined, true)).then(
			() => (settled = true)
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(settled).toBe(false);

		for (const e of running) end_request_scope(request_scope(e.request));
		await Promise.all(looks);
		await vi.advanceTimersByTimeAsync(0);
		expect(settled).toBe(true);
		expect(started).toBe(PAGE_LOOKUPS_AT_ONCE);
		expect(render_page(undefined, waiting)!.data).toEqual({});
		const miss = said.mock.calls.map((c) => c.join(' ')).find((t) => t.includes('/waiting'));
		expect(miss).toContain(
			`all ${PAGE_LOOKUPS_AT_ONCE} page loads for lookups are still running past their deadline`
		);
		expect(count_of(said, 'outside_page_lookups_stuck')).toBe(1);
	});

	it('already in line takes a place that frees before every place is stuck, and is answered', async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const ends: (() => void)[] = [];
		const fetch = kit_fetch(
			() =>
				new Promise<Response>((resolve) =>
					ends.push(() => resolve(new Response(kit_data({ who: 'visitor' }))))
				)
		);
		const running = Array.from({ length: PAGE_LOOKUPS_AT_ONCE }, () => hole_request(fetch));
		const looks = running.map((e) => Promise.resolve(prepare_render_page(e, undefined, true)));
		await vi.advanceTimersByTimeAsync(0);
		const waiting = hole_request(fetch, 'https://a.test/waiting');
		let settled = false;
		const looking = Promise.resolve(prepare_render_page(waiting, undefined, true)).then(
			() => (settled = true)
		);
		await vi.advanceTimersByTimeAsync(0);

		// every place but the last gives up; the last one's load ends: its place goes to the one in line
		for (const e of running.slice(0, -1)) end_request_scope(request_scope(e.request));
		ends[PAGE_LOOKUPS_AT_ONCE - 1]!();
		await vi.advanceTimersByTimeAsync(0);
		expect(ends).toHaveLength(PAGE_LOOKUPS_AT_ONCE + 1);
		expect(settled).toBe(false);
		ends.at(-1)!();
		await looking;
		expect(render_page(undefined, waiting)!.data).toEqual({ who: 'visitor' });
		while (ends.length) ends.shift()!();
		await Promise.all(looks);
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
		await vi.waitFor(() => expect(running).toBe(PAGE_LOOKUPS_AT_ONCE));
		for (let answered = 0; answered < total; answered++) {
			await vi.waitFor(() => expect(gates.length).toBeGreaterThan(0));
			gates.shift()!();
		}
		await all;
		expect(most).toBe(PAGE_LOOKUPS_AT_ONCE);
		for (const e of events) expect(render_page(undefined, e)!.data).toEqual({ who: 'visitor' });
	});

	it('whose answer cannot be read is said with its reason and gives its place back', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const broken = (async () => ({
			ok: true,
			status: 200,
			body: {
				getReader() {
					throw new Error('the body is locked');
				}
			}
		})) as unknown as RequestEvent['fetch'];
		for (let i = 0; i <= PAGE_LOOKUPS_AT_ONCE; i++)
			await prepare_render_page(hole_request(broken, 'https://a.test/broken'), undefined, true);
		expect(said.mock.calls.flat().join('\n')).toContain('the lookup failed (the body is locked)');
		const working = hole_request(
			(async () => new Response(kit_data({ ok: 1 }))) as RequestEvent['fetch']
		);
		await prepare_render_page(working, undefined, true);
		expect(render_page(undefined, working)!.data).toEqual({ ok: 1 });
	});

	it('that fails on many pages says at most a few lines a window, sums the window up once it is over, and says a page left out on its next miss', async () => {
		let now = 2 ** 50;
		vi.spyOn(clock, 'mono').mockImplementation(() => now);
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const failing = (async () => new Response(null, { status: 503 })) as RequestEvent['fetch'];
		const look = (page: string) =>
			prepare_render_page(hole_request(failing, `https://a.test/many/${page}`), undefined, true);
		const extra = 5;
		for (let i = 0; i < PAGE_LOOKUP_LINES_PER_WINDOW + extra; i++) await look(`p${i}`);
		expect(said).toHaveBeenCalledTimes(PAGE_LOOKUP_LINES_PER_WINDOW);
		now += PAGE_LOOKUP_LINES_WINDOW_MS;
		await look(`p${PAGE_LOOKUP_LINES_PER_WINDOW}`);
		expect(said).toHaveBeenCalledTimes(PAGE_LOOKUP_LINES_PER_WINDOW + 2);
		const sum = said.mock.calls.at(-2)!.join(' ');
		expect(sum).toContain('outside_page_data_missed');
		expect(sum).toContain(`${PAGE_LOOKUP_LINES_PER_WINDOW + extra} page lookups missed`);
		expect(sum).toContain(`${extra} of them not said`);
		const line = said.mock.calls.at(-1)!.join(' ');
		expect(line).toContain(`/many/p${PAGE_LOOKUP_LINES_PER_WINDOW}`);
	});

	it('whose page loads never end hears the give-up on its signal, says once that every place is stuck, and recovers when the stuck loads are written off', async () => {
		vi.useFakeTimers();
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const signals: (AbortSignal | null)[] = [];
		let hang = true;
		const fetch = ((_: string, init?: RequestInit) => {
			if (!hang) return Promise.resolve(new Response(kit_data({ who: 'visitor' })));
			signals.push(init?.signal ?? null);
			return new Promise<Response>(() => {});
		}) as RequestEvent['fetch'];
		const stuck = Array.from({ length: PAGE_LOOKUPS_AT_ONCE }, () =>
			Promise.resolve(prepare_render_page(hole_request(fetch), undefined, true))
		);
		await vi.advanceTimersByTimeAsync(DEADLINE_MS);
		await Promise.all(stuck);
		expect(signals).toHaveLength(PAGE_LOOKUPS_AT_ONCE);
		for (const signal of signals) expect(signal?.aborted).toBe(true);

		for (let i = 0; i < 3; i++) {
			const late = hole_request(fetch, `https://a.test/stuck/${i}`);
			await prepare_render_page(late, undefined, true);
			expect(render_page(undefined, late)!.data).toEqual({});
		}
		expect(signals).toHaveLength(PAGE_LOOKUPS_AT_ONCE);
		expect(count_of(said, 'outside_page_lookups_stuck')).toBe(1);

		hang = false;
		await vi.advanceTimersByTimeAsync(WRITE_OFF_MS - DEADLINE_MS);
		expect(count_of(said, 'outside_page_lookup_written_off')).toBe(PAGE_LOOKUPS_AT_ONCE);
		const after = hole_request(fetch);
		await prepare_render_page(after, undefined, true);
		expect(render_page(undefined, after)!.data).toEqual({ who: 'visitor' });
	});

	it("given up keeps its place while ogygia's handle still answers its data request, and gives it back when that answer ends", async () => {
		vi.useFakeTimers();
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const ends: (() => void)[] = [];
		let started = 0;
		const fetch = kit_fetch(() => {
			started++;
			return new Promise<Response>((resolve) =>
				ends.push(() => resolve(new Response(kit_data({ who: 'visitor' }))))
			);
		});
		const given_up = Array.from({ length: PAGE_LOOKUPS_AT_ONCE }, () =>
			Promise.resolve(prepare_render_page(hole_request(fetch), undefined, true))
		);
		await vi.advanceTimersByTimeAsync(DEADLINE_MS);
		await Promise.all(given_up);
		const late = hole_request(fetch);
		await prepare_render_page(late, undefined, true);
		expect(started).toBe(PAGE_LOOKUPS_AT_ONCE);

		while (ends.length) ends.shift()!();
		await vi.advanceTimersByTimeAsync(0);
		const after = hole_request(fetch);
		const looking = Promise.resolve(prepare_render_page(after, undefined, true));
		await vi.advanceTimersByTimeAsync(0);
		ends.shift()!();
		await looking;
		expect(render_page(undefined, after)!.data).toEqual({ who: 'visitor' });
	});

	it('for a request that already ended starts no page load and says nothing', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const fetch = vi.fn(async () => new Response(kit_data({ ok: 1 })));
		const event = hole_request(fetch as unknown as RequestEvent['fetch']);
		end_request_scope(request_scope(event.request));
		await prepare_render_page(event, undefined, true);
		expect(fetch).not.toHaveBeenCalled();
		expect(said).not.toHaveBeenCalled();
	});

	it('that misses is counted, repeats on a page already said included, and a window with misses not said one by one is summed up on the next lookup, a working one too', async () => {
		let now = 2 ** 51;
		vi.spyOn(clock, 'mono').mockImplementation(() => now);
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const failing = (async () => new Response(null, { status: 503 })) as RequestEvent['fetch'];
		const working = (async () => new Response(kit_data({ ok: 1 }))) as RequestEvent['fetch'];
		const look = (fetch: RequestEvent['fetch'], page: string) =>
			prepare_render_page(hole_request(fetch, `https://a.test/sum/${page}`), undefined, true);
		for (let i = 0; i < 3; i++) for (const page of ['a', 'b', 'c']) await look(failing, page);
		expect(count_of(said, 'outside_page_data_unavailable')).toBe(3);
		expect(count_of(said, 'outside_page_data_missed')).toBe(0);

		now += PAGE_LOOKUP_LINES_WINDOW_MS;
		await look(working, 'a');
		expect(count_of(said, 'outside_page_data_missed')).toBe(1);
		const sum = said.mock.calls.at(-1)!.join(' ');
		expect(sum).toContain('9 page lookups missed');
		expect(sum).toContain('6 of them not said');

		now += PAGE_LOOKUP_LINES_WINDOW_MS;
		await look(working, 'b');
		expect(count_of(said, 'outside_page_data_missed')).toBe(1);
	});
});

const count_of = (said: { mock: { calls: unknown[][] } }, code: string) =>
	said.mock.calls.filter((call) => call.join(' ').includes(code)).length;

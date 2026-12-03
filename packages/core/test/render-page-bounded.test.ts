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

vi.mock('../src/policies.ts', async (original) => {
	const actual = await original<typeof import('../src/policies.ts')>();
	const { policy } = await import('@ogygia/machine');
	return {
		...actual,
		page_facts: policy({ attempts: 1, backoff: 0, jitter: 0, deadline: 200 })
	};
});

const { prepare_render_page, render_page, PAGE_LOOKUPS_AT_ONCE } =
	await import('../src/server/render-page.ts');
const { configure_islands_endpoint } = await import('../src/server/endpoint.ts');
configure_islands_endpoint(undefined);

const kit_data = (data: Record<string, unknown>) =>
	`${JSON.stringify({
		type: 'data',
		nodes: [{ type: 'data', data: JSON.parse(devalue.stringify(data)), uses: {} }]
	})}\n`;

let n = 0;
function hole_request(fetch: RequestEvent['fetch']): RequestEvent {
	const url = `https://a.test/__ogygia__?r=${n++}`;
	return {
		url: new URL(url),
		request: new Request(url, { headers: { referer: 'https://a.test/landing' } }),
		params: {},
		route: { id: null },
		fetch,
		cookies: { get: () => undefined }
	} as unknown as RequestEvent;
}

afterEach(() => vi.restoreAllMocks());

describe('a page lookup', () => {
	it('whose data request never answers ends at its deadline, renders an empty page and is said in production', async () => {
		const said = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const event = hole_request((() => new Promise<Response>(() => {})) as RequestEvent['fetch']);
		const started = Date.now();
		const ready = Promise.resolve(prepare_render_page(event, undefined, true)).then(() => 'ready');
		const outcome = await Promise.race([
			ready,
			new Promise((r) => setTimeout(() => r('still waiting'), 1_000))
		]);
		expect(outcome).toBe('ready');
		expect(Date.now() - started).toBeLessThan(1_000);
		expect(render_page(undefined, event)!.data).toEqual({});
		expect(said.mock.calls.flat().join('\n')).toContain('outside_page_data_unavailable');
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

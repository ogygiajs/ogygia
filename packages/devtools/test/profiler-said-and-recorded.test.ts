// What a production profiler says and records (#2304): a secret too short to open its pages still
// owns them with the clear 404, a report records the interval its profile sampled at, and a report
// the store could not keep is said, with or without OGYGIA_PROFILER_DEBUG. Driven through the real
// handle, with a real inspector session.
import { afterEach, expect, test, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { profiler } from '../src/profiler/index.ts';
import { MemoryStore, type ProfilerStore } from '../src/profiler/storage/index.ts';

const dev_switch = vi.hoisted(() => ({ dev: false }));
vi.mock('../src/profiler/env.ts', () => ({ detect_dev: () => dev_switch.dev }));

afterEach(() => {
	dev_switch.dev = false;
	vi.restoreAllMocks();
});

function make_event(
	path: string,
	init: { method?: string; headers?: Record<string, string> } = {}
): RequestEvent {
	const url = new URL(`https://example.com${path}`);
	return {
		url,
		request: new Request(url, { method: init.method ?? 'GET', headers: init.headers ?? {} }),
		route: { id: null },
		getClientAddress: () => '203.0.113.1',
		cookies: {
			get: () => undefined,
			set() {},
			delete() {},
			getAll: () => [],
			serialize: () => ''
		},
		fetch: async () => new Response('<html><body>ok</body></html>')
	} as unknown as RequestEvent;
}
const call = (
	handle: ReturnType<typeof profiler>,
	path: string,
	init?: { method?: string; headers?: Record<string, string> }
) => handle({ event: make_event(path, init), resolve: async () => new Response('app') });

/** a window recorded through the profiler's own endpoints (the dev server's Record button) */
async function record_window(handle: ReturnType<typeof profiler>): Promise<void> {
	const start = await (await call(handle, '/__profiler/window/start', { method: 'POST' })).json();
	const stop = await call(handle, '/__profiler/window/stop', {
		method: 'POST',
		headers: { 'x-og-window': start.id }
	});
	expect(stop.status).toBe(200);
}

function store_of(put: ProfilerStore['putReport']): ProfilerStore {
	const memory = new MemoryStore();
	return {
		kind: 'memory',
		putReport: put,
		getReport: (id) => memory.getReport(id),
		listReports: (limit) => memory.listReports(limit),
		deleteReport: (id) => memory.deleteReport(id)
	};
}

test('a secret under 16 bytes answers the profiler’s path with the clear 404, never the app', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const handle = profiler({ secret: 'too-short' });
	const res = await call(handle, '/__profiler');
	expect(res.status).toBe(404);
	const text = await res.text();
	expect(text).not.toBe('app');
	expect(text).toContain('16 bytes');
});

test('a report records the interval its profile sampled at, not the option it was clamped from', async () => {
	dev_switch.dev = true;
	const put = vi.fn<ProfilerStore['putReport']>(async () => {});
	const handle = profiler({ secret: 'k', sampleInterval: 5000, store: store_of(put) });
	await record_window(handle);
	await vi.waitFor(() => expect(put).toHaveBeenCalled());
	const dump = JSON.parse(put.mock.calls[0][0].dump) as { meta: { sample_interval_us: number } };
	// a recorded window samples at most every millisecond, whatever the option asks
	expect(dump.meta.sample_interval_us).toBe(1000);
}, 30_000);

test('a report the store fails to keep is said, without OGYGIA_PROFILER_DEBUG', async () => {
	dev_switch.dev = true;
	const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
	const put = vi.fn<ProfilerStore['putReport']>(async () => {
		throw new Error('disk full');
	});
	const handle = profiler({ secret: 'k', store: store_of(put) });
	await record_window(handle);
	await vi.waitFor(() => expect(put).toHaveBeenCalled());
	await vi.waitFor(() =>
		expect(errors.mock.calls.map(([e]) => (e as { code?: string }).code)).toContain(
			'devtools_profiler_put_report_failed'
		)
	);
}, 30_000);

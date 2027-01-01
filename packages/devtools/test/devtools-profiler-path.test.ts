// THE DOCK FINDS THE PROFILER AT ITS OWN PATH (#2304): a build names the profiler's `path` to the
// dock, whose tabs ask there, not at the default `/__profiler`. And a production profiler with no
// secret names the option that turns it on where it lives, `devtools()`.
import { afterEach, expect, test, vi } from 'vitest';
import type { Plugin } from 'vite';
import type { RequestEvent } from '@sveltejs/kit';
import { devtools } from '../src/vite.ts';

vi.mock('../src/profiler/env.ts', () => ({ detect_dev: () => false }));

afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetModules();
});

const define_of = (options: Parameters<typeof devtools>[0]) => {
	const vite = devtools(options)[1] as Plugin & {
		config: (c: object, env: { command: 'serve' | 'build'; mode: string }) => { define?: object };
	};
	return vite.config({}, { command: 'serve', mode: 'development' }).define ?? {};
};

test("the build names the profiler's path to the dock, the default when none is set", () => {
	expect(define_of({ profiler: { path: '/ops/profiler' } })).toMatchObject({
		__OGYGIA_PROFILER_BASE__: JSON.stringify('/ops/profiler')
	});
	expect(define_of({ profiler: true })).toMatchObject({
		__OGYGIA_PROFILER_BASE__: JSON.stringify('/__profiler')
	});
});

test("the Record tab's probe asks at the path the build named", async () => {
	vi.stubGlobal('__OGYGIA_PROFILER_BASE__', '/ops/profiler');
	const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
	vi.stubGlobal('fetch', fetch);
	const { profiler_probe } = await import('../src/devtools/profiler-probe.ts');
	expect(await profiler_probe(() => {}).get()).toBe(true);
	expect(fetch).toHaveBeenCalledWith('/ops/profiler', { redirect: 'manual' });
});

test('a production profiler with no secret says to set it in devtools(), where the option lives', async () => {
	const { profiler } = await import('../src/profiler/index.ts');
	const handle = profiler({ secret: '' });
	const url = new URL('https://example.com/__profiler');
	const res = await handle({
		event: {
			url,
			request: new Request(url),
			route: { id: null },
			getClientAddress: () => '203.0.113.1',
			cookies: {
				get: () => undefined,
				getAll: () => [],
				set() {},
				delete() {},
				serialize: () => ''
			},
			fetch: async () => new Response('ok')
		} as unknown as RequestEvent,
		resolve: async () => new Response('app')
	});
	expect(res.status).toBe(404);
	const text = await res.text();
	expect(text).toContain('devtools({ profiler: { secret } })');
	expect(text).not.toContain('ogygia({');
});

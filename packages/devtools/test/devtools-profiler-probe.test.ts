/**
 * THE RECORD TAB'S PROFILER PROBE (devtools/profiler-probe.ts): asked once and kept, but a probe the
 * network failed is not kept, so the next ask probes again.
 */
import { afterEach, expect, test, vi } from 'vitest';
import { profiler_probe } from '../src/devtools/profiler-probe.ts';

afterEach(() => {
	vi.unstubAllGlobals();
});

test('a probe the network fails is not kept, and the next ask probes again', async () => {
	const fetch = vi
		.fn()
		.mockRejectedValueOnce(new TypeError('Failed to fetch'))
		.mockResolvedValue(new Response(null, { status: 200 }));
	vi.stubGlobal('fetch', fetch);
	const heard: boolean[] = [];
	const probe = profiler_probe((here) => heard.push(here));

	await expect(probe.get()).rejects.toThrow('Failed to fetch');
	expect(await probe.get()).toBe(true);
	expect(await probe.get()).toBe(true);
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(heard).toEqual([true]);
});

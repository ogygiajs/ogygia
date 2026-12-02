import { afterEach, expect, it, vi } from 'vitest';
import { find_local_profiler } from '../src/mcp.ts';

afterEach(() => {
	vi.restoreAllMocks();
});

/** Every local port answers as `answer` says; each request's URL and key header are kept. */
function local(answer: (port: number) => Response | null) {
	const asked: { url: string; key: string | null }[] = [];
	vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
		const url = String(input instanceof Request ? input.url : input);
		asked.push({ url, key: new Headers(init?.headers).get('x-profiler-key') });
		const res = answer(Number(new URL(url).port));
		if (!res) throw new TypeError('fetch failed');
		return res;
	});
	return asked;
}

it('finding the local profiler sends no local server the profiler key', async () => {
	const asked = local((port) => {
		if (port === 4173)
			return new Response(null, { status: 302, headers: { location: '/__profiler/login' } });
		if (port === 5173) return new Response('<p>another app</p>', { status: 200 });
		return null;
	});
	const hits = await find_local_profiler('/__profiler', 'the-secret');
	expect(asked.length).toBeGreaterThan(0);
	expect(asked.filter((a) => a.key !== null)).toEqual([]);
	expect(hits).toContain('http://localhost:4173');
});

it('a base that names another port or host is never probed', async () => {
	const asked = local(() => new Response('ok', { status: 200 }));
	expect(await find_local_profiler(':9999/x', 'the-secret')).toEqual([]);
	expect(await find_local_profiler('.evil.example/x', 'the-secret')).toEqual([]);
	expect(asked).toEqual([]);
});

import { afterEach, expect, it, vi } from 'vitest';
import { budget, cacheUrl, cloudflare, learn, type Fill } from '../src/edge/cloudflare-half.ts';
import { boundKey, edgeKey } from '../src/edge/key.ts';
import { serializeEdgeCache } from '../src/edge/wire.ts';

const T0 = Date.UTC(2026, 0, 1);

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

function stub_cache(): Map<string, Response> {
	const kept = new Map<string, Response>();
	vi.stubGlobal('caches', {
		default: {
			match: async (url: string) => kept.get(url)?.clone(),
			put: async (url: string, res: Response) => void kept.set(url, res),
			delete: async (url: string) => kept.delete(url)
		}
	});
	return kept;
}

const put = (url: string) => ({ url, res: new Response(null) });

it("a fill's leaf is put after its chain, and only when the whole chain fit the budget left (#130)", () => {
	stub_cache();
	const fills: Fill[] = [
		{ nodes: [put('n1'), put('n2')], leaf: put('l1') },
		{ nodes: [put('n3'), put('n4')], leaf: put('l2') }
	];
	expect(
		budget(4, 0)
			.puts()
			.plan(fills)
			.map((p) => p.url)
	).toEqual(['n1', 'n2', 'l1', 'n3']);
	expect(
		budget(2, 0)
			.puts()
			.plan(fills)
			.map((p) => p.url)
	).toEqual(['n1', 'n2']);
});

const grant = (key: string, extra: Record<string, string> = {}) =>
	new Response('page', {
		headers: {
			'og-key-granted': key,
			'og-edge-cache': serializeEdgeCache({ ttl: 600, swr: 0, sie: 0, until: Infinity, read: T0 }),
			...extra
		}
	});

it('an answer granted under another key than the one it was read under is not kept', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
	expect(await learn(grant('l.%2Fother'), 'https://app.test/p', 'l.%2Fp', 'app.test', T0)).toBe(
		null
	);
});

it('a granted answer is kept without its cookies, public for what is left of its life, tagged with og-tags', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0 + 100_000);
	const fill = await learn(
		grant('l.%2Fp', {
			'set-cookie': 'a=1',
			'cache-control': 'private, no-store',
			'og-tags': 't1,t2'
		}),
		'https://app.test/p',
		'l.%2Fp',
		'app.test',
		T0 + 100_000
	);
	const kept = fill?.leaf?.res;
	expect(kept).toBeTruthy();
	expect(kept!.headers.get('set-cookie')).toBeNull();
	expect(kept!.headers.get('cache-control')).toBe('public, max-age=500');
	expect(kept!.headers.get('og-origin-cache-control')).toBe('private, no-store');
	expect(kept!.headers.get('cache-tag')).toBe('t1,t2');
});

function stub_origin(): { asked: () => number } {
	let asked = 0;
	vi.stubGlobal('fetch', async () => {
		asked++;
		return new Response('<p>page</p>', { headers: { 'content-type': 'text/html' } });
	});
	return { asked: () => asked };
}

it("the half registers its puts with waitUntil before the visitor's response returns (#140)", async () => {
	stub_cache();
	stub_origin();
	const half = cloudflare({ origin: 'https://origin.test', programs: {} });
	const waits: Promise<unknown>[] = [];
	const res = await half.fetch(
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } }),
		{},
		{ waitUntil: (p) => void waits.push(p) }
	);
	expect(waits).toHaveLength(1);
	await res.text();
	await Promise.all(waits);
});

it('a page read the edge holds nothing for asks origin once', async () => {
	stub_cache();
	const origin = stub_origin();
	const half = cloudflare({ origin: 'https://origin.test', programs: {} });
	const waits: Promise<unknown>[] = [];
	const res = await half.fetch(
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } }),
		{},
		{ waitUntil: (p) => void waits.push(p) }
	);
	await res.text();
	await Promise.all(waits);
	expect(origin.asked()).toBe(1);
});

it('a hit on a copy whose origin sent no cache-control reaches the browser with none, never the edge lifetime', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
	const kept = stub_cache();
	stub_origin();
	const inbound = new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } });
	kept.set(
		cacheUrl(inbound, await boundKey(edgeKey('l', '/p', [], []))),
		new Response('<p>kept</p>', {
			headers: {
				'cache-control': 'public, max-age=500',
				'og-edge-cache': serializeEdgeCache({ ttl: 600, swr: 0, sie: 0, until: Infinity, read: T0 })
			}
		})
	);
	const half = cloudflare({ origin: 'https://origin.test', programs: {} });
	const res = await half.fetch(inbound, {}, { waitUntil: () => undefined });
	expect(await res.text()).toBe('<p>kept</p>');
	expect(res.headers.get('cache-control')).toBeNull();
});

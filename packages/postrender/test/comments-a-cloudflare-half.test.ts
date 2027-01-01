import { afterEach, expect, it, vi } from 'vitest';
import { CLOUDFLARE_MAX_FILL_MS } from '../src/defaults.ts';
import {
	budget,
	cacheUrl,
	cloudflare,
	includeRequest,
	learn,
	nodeUrl,
	type Fill
} from '../src/edge/cloudflare-half.ts';
import { esi_markup } from '../src/edge/esi.ts';
import { boundKey, edgeKey, NO_CACHE } from '../src/edge/key.ts';
import { parseLogRecord } from '../src/edge/record.ts';
import type { EdgeNodeSource } from '../src/edge/walk.ts';
import { serializeEdgeCache } from '../src/edge/wire.ts';
import { node_answer } from '../src/origin-edge.ts';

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

it('a POST through the Worker reaches origin with its body', async () => {
	stub_cache();
	const bodies: string[] = [];
	vi.stubGlobal('fetch', async (req: Request) => {
		bodies.push(await req.text());
		return new Response('ok');
	});
	const half = cloudflare({ origin: 'https://origin.test', programs: {} });
	const { res } = await through(
		half,
		new Request('https://app.test/hook', {
			method: 'POST',
			headers: { 'cf-ray': 'r', 'content-type': 'text/plain' },
			body: 'hello'
		})
	);
	expect(res.status).toBe(200);
	expect(bodies).toEqual(['hello']);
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

it('the half ignores an og-vid whose consent was withdrawn: origin is asked under the key of a request with none, and the record names none', async () => {
	const sources: readonly EdgeNodeSource[] = [
		{
			pure: { kind: 'echo' },
			key: {
				cookie: 'og-vid',
				mint: { days: 400, consent: { cookie: 'consent-cookie', value: 'yes' } }
			}
		}
	];
	const seen: { key: string | null; vid: string | null }[] = [];
	for (const cookie of ['consent-cookie=no', 'og-vid=aaaaaaaaaaaa; consent-cookie=no']) {
		const kept = stub_cache();
		const node = node_answer({ name: 'who', sources });
		kept.set(
			nodeUrl('app.test', await boundKey(edgeKey('n', '/p', [], []))),
			new Response(null, { headers: node.headers })
		);
		let key: string | null = null;
		vi.stubGlobal('fetch', async (req: Request) => {
			key = req.headers.get('og-key');
			return new Response('<p>page</p>', { headers: { 'content-type': 'text/html' } });
		});
		const lines: string[] = [];
		const log = vi.spyOn(console, 'log').mockImplementation((l: string) => void lines.push(l));
		const half = cloudflare({
			origin: 'https://origin.test',
			programs: { echo: (_p: unknown, id: string) => (id === '' ? 'none' : 'id') }
		});
		const waits: Promise<unknown>[] = [];
		const res = await half.fetch(
			new Request('https://app.test/p', { headers: { 'cf-ray': 'r', cookie } }),
			{},
			{ waitUntil: (p) => void waits.push(p) }
		);
		await res.text();
		await Promise.all(waits);
		log.mockRestore();
		const record = lines.map(parseLogRecord).find((r) => r !== null);
		seen.push({ key, vid: record?.vid ?? null });
	}
	expect(seen[0]!.key).not.toBeNull();
	expect(seen[1]).toEqual(seen[0]);
	expect(seen[1]!.vid).toBeNull();
});

/** One request through the half: its response's text, the waits it registered settled, and the
 *  log records it wrote. */
async function through(
	half: ReturnType<typeof cloudflare>,
	request: Request,
	before_body: () => void = () => {}
): Promise<{ res: Response; text: string; records: ReturnType<typeof parseLogRecord>[] }> {
	const lines: string[] = [];
	const log = vi.spyOn(console, 'log').mockImplementation((l: string) => void lines.push(l));
	const waits: Promise<unknown>[] = [];
	try {
		const res = await half.fetch(request, {}, { waitUntil: (p) => void waits.push(p) });
		before_body();
		const text = await res.text();
		await Promise.all(waits);
		return { res, text, records: lines.map(parseLogRecord).filter((r) => r !== null) };
	} finally {
		log.mockRestore();
	}
}

it('an include src that is not a URL is refused, and the hole keeps its fallback', () => {
	const inbound = new Request('https://app.test/p');
	expect(includeRequest(inbound, 'http://[', {} as never, '/__ogygia__')).toBeNull();
});

it('a fill whose body fails to read stores nothing', async () => {
	const broken = new Response(
		new ReadableStream({
			pull(c) {
				c.error(new Error('reset'));
			}
		})
	);
	expect(await learn(broken, 'https://app.test/p', 'l.%2Fp', 'app.test', Date.now())).toBeNull();
});

it('a fill whose body is still coming at maxFillMs stores nothing', async () => {
	vi.useFakeTimers({
		toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval']
	});
	vi.setSystemTime(T0);
	const slow = new Response(new ReadableStream({ pull: () => new Promise(() => {}) }));
	const fill = learn(slow, 'https://app.test/p', 'l.%2Fp', 'app.test', T0);
	await vi.advanceTimersByTimeAsync(CLOUDFLARE_MAX_FILL_MS);
	expect(await fill).toBeNull();
});

it('an origin that cannot be reached is answered 502, and the page is recorded as an error, not a throw', async () => {
	stub_cache();
	vi.stubGlobal('fetch', async () => {
		throw new TypeError('fetch failed');
	});
	const half = cloudflare({ origin: 'https://origin.test', programs: {} });
	const { res, records } = await through(
		half,
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } })
	);
	expect(res.status).toBe(502);
	expect(records[0]).toMatchObject({ kind: 'page', cache: 'error', error: null });
});

it('a page read the cache fails is sent to origin as a bypass, and recorded as a throw', async () => {
	let asked = 0;
	vi.stubGlobal('caches', {
		default: {
			match: async () => {
				throw new Error('cache down');
			},
			put: async () => undefined,
			delete: async () => false
		}
	});
	const keys: (string | null)[] = [];
	vi.stubGlobal('fetch', async (req: Request) => {
		asked++;
		keys.push(req.headers.get('og-key'));
		return new Response('<p>page</p>', { headers: { 'content-type': 'text/html' } });
	});
	const half = cloudflare({ origin: 'https://origin.test', programs: {} });
	const { res, text, records } = await through(
		half,
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } })
	);
	expect(res.status).toBe(200);
	expect(text).toBe('<p>page</p>');
	expect(asked).toBe(1);
	expect(keys).toEqual([NO_CACHE]);
	expect(records[0]).toMatchObject({ kind: 'page', error: 'throw' });
});

it('a hole whose read throws keeps its fallback, and its record says throw', async () => {
	let broken = false;
	vi.stubGlobal('caches', {
		default: {
			match: async () => {
				if (broken) throw new Error('cache down');
				return undefined;
			},
			put: async () => undefined,
			delete: async () => false
		}
	});
	vi.stubGlobal(
		'fetch',
		async () =>
			new Response(`<p>${esi_markup('<i>fallback</i>', '/__ogygia__/r/1')}</p>`, {
				headers: { 'content-type': 'text/html' }
			})
	);
	const half = cloudflare({
		origin: 'https://origin.test',
		programs: {},
		esi: true,
		endpoint: '/__ogygia__'
	});
	const { text, records } = await through(
		half,
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } }),
		() => {
			broken = true;
		}
	);
	expect(text).toBe('<p><i>fallback</i></p>');
	expect(records.find((r) => r!.kind === 'hole')).toMatchObject({ error: 'throw' });
});

it('an observer that throws is said, and the request still ends', async () => {
	stub_cache();
	stub_origin();
	const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
	const half = cloudflare({
		origin: 'https://origin.test',
		programs: {},
		observe: () => {
			throw new Error('observer broke');
		}
	});
	const { res } = await through(
		half,
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } })
	);
	expect(res.status).toBe(200);
	const said = errors.mock.calls.map((c) => String(c[0])).join('\n');
	expect(said).toContain('postrender_observe_failed');
	expect(said).not.toContain('postrender_edge_failed');
	errors.mockRestore();
});

it('a fill that fails stores nothing, and the request still ends', async () => {
	stub_cache();
	const long_at = 'x'.repeat(4_000);
	vi.stubGlobal(
		'fetch',
		async () =>
			new Response('<p>page</p>', {
				headers: { 'content-type': 'text/html', 'og-chain': `leaf;at="${long_at}"` }
			})
	);
	const digest = crypto.subtle.digest.bind(crypto.subtle);
	vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (alg, data) => {
		if ((data as Uint8Array).byteLength > 3_000) throw new Error('digest broke');
		return digest(alg, data as BufferSource);
	});
	const ended: unknown[] = [];
	const half = cloudflare({
		origin: 'https://origin.test',
		programs: {},
		observe: (t) => void ended.push(t)
	});
	const { res, text } = await through(
		half,
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } })
	);
	expect(res.status).toBe(200);
	expect(text).toBe('<p>page</p>');
	expect(ended).toHaveLength(1);
	vi.restoreAllMocks();
});

it('puts the cache refuses are said, and the request still ends', async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
	vi.stubGlobal('caches', {
		default: {
			match: async () => undefined,
			put: async () => {
				throw new Error('cache full');
			},
			delete: async () => false
		}
	});
	vi.stubGlobal('fetch', async (req: Request) => grant(req.headers.get('og-key')!));
	const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
	const half = cloudflare({ origin: 'https://origin.test', programs: {} });
	const { res } = await through(
		half,
		new Request('https://app.test/p', { headers: { 'cf-ray': 'r' } })
	);
	expect(res.status).toBe(200);
	expect(errors.mock.calls.map((c) => String(c[0])).join('\n')).toContain('postrender_edge_failed');
	errors.mockRestore();
});

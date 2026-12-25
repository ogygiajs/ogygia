import https from 'node:https';
import { createServer, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { akamai as akamaiEdge } from '../src/edge/akamai.ts';
import { cloudflare as cloudflareEdge } from '../src/edge/cloudflare-half.ts';
import { cloudfrontFunction } from '../src/edge/cloudfront.ts';
import { member_hash } from '../src/edge/wire.ts';
import type { EdgeNodeSource } from '../src/edge/walk.ts';
import { mtls } from '../src/mtls.ts';
import { chain_header, keyed_vary, prove_key, read_edge_headers } from '../src/origin-edge.ts';
import { memory } from '../src/backends/memory.ts';
import { akamai } from '../src/targets/akamai.ts';
import { cloudflare } from '../src/targets/cloudflare.ts';
import { cloudfront } from '../src/targets/cloudfront.ts';
import { TEST_EDGE_CERT } from '../src/testing/cert.ts';
import { differential } from '../src/testing/differential.ts';
import { edgeConformance } from '../src/testing/edge-conformance.ts';
import {
	emulate,
	start_emulator,
	to_origin,
	type Emulator,
	type FetchOrigin
} from '../src/testing/emulate.ts';

/** A lease store this test never takes: the target only checks it is marked shared and atomic. */
const local = memory({ maxBytes: 1 << 20 });
const SHARED_LEASE = { ...local, caps: { ...local.caps, shared: true, atomicCompare: true } };

const CLOUDFLARE = cloudflare({
	zoneId: 'zone',
	apiToken: 'token',
	site: 'https://www.example.com',
	origin: 'origin.example.com'
});

edgeConformance({
	target: CLOUDFLARE,
	edge: cloudflareEdge({ origin: 'https://origin.example.com', programs: {} }),
	profile: 'cloudflare'
});

edgeConformance({
	target: akamai({
		purge: { host: 'akab.example.com', clientToken: 'c', clientSecret: 's', accessToken: 'a' },
		tier: 'dynamic',
		maxFillMs: 30_000
	}),
	edge: akamaiEdge({ tier: 'dynamic', endpoint: '/__ogygia__', programs: {} }),
	profile: 'akamai'
});

edgeConformance({
	target: cloudfront({
		distributionId: 'E1',
		credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
		behaviors: ['*'],
		tagHeader: 'og-cf-tags',
		kvsArn: 'arn:aws:cloudfront::123456789012:key-value-store/emu',
		lease: SHARED_LEASE
	}),
	edge: {
		request: cloudfrontFunction({ event: 'viewer-request', app: 'app' }),
		response: cloudfrontFunction({ event: 'viewer-response', app: 'app' })
	},
	profile: 'cloudfront',
	app: 'app'
});

differential({
	owners: [
		{
			prefix: 'c:',
			recompute: (request, name) =>
				/(?:^|;\s*)theme=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1] ??
				(name === 'c:theme' ? '' : undefined),
			carrier: (name) => (name === 'c:theme' ? { edge: [{ cookie: 'theme' }] } : undefined)
		},
		{
			prefix: 'h:',
			recompute: (request) => request.headers.get('x-tier') ?? '',
			carrier: () => ({ edge: [{ header: 'x-tier' }] })
		}
	],
	programs: {},
	varies: ['c:theme', 'h:tier'],
	seed: 0x5eed,
	n: 500
});

/** A pure program keyed on og-vid: the bucket is the id's first character's parity. */
const BUCKET: readonly EdgeNodeSource[] = [
	{ pure: { kind: 'parity' }, key: { cookie: 'og-vid', mint: { days: 400 } } }
];
const BUCKET_HASH = member_hash('bucket', BUCKET);
const parity = (id: string): string => (id === '' ? 'control' : String(id.charCodeAt(0) % 2));

describe('the Cloudflare half under emulation', () => {
	const proof = mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' });
	const seen: { cookie: string | null; proven: boolean; rid: string | null }[] = [];
	let emu: Emulator;
	beforeAll(async () => {
		emu = await start_emulator({
			profile: 'cloudflare',
			edge: cloudflareEdge({
				origin: 'https://origin.example.com',
				programs: { parity: (_p, id) => parity(id) }
			}),
			cert: TEST_EDGE_CERT,
			origin: (async (request: Request, platform: Parameters<FetchOrigin>[1]) => {
				const proven = proof.prove(request, platform).ok;
				const e = read_edge_headers((n) => request.headers.get(n), proven);
				const cookie = request.headers.get('cookie');
				seen.push({ cookie, proven, rid: e.rid });
				const id = /(?:^|;\s*)og-vid=([^;]*)/.exec(cookie ?? '')?.[1] ?? '';
				const walk: [string, string][] = [['bucket', parity(id)]];
				const headers = new Headers({ 'content-type': 'text/html' });
				if (proven)
					headers.set(
						'og-chain',
						chain_header('/b', walk, [BUCKET_HASH], [{ name: 'bucket', sources: BUCKET }])
					);
				if ((await prove_key(e.key, { resource: '/b', walk, hashes: [BUCKET_HASH] })).ok) {
					const g = CLOUDFLARE.grant({
						resource: { host: 'example.com', path: '/b' } as never,
						until: Infinity,
						tags: ['og.r.b'],
						node: false,
						esi: false,
						aging: 'read',
						life: { ttl: 60, swr: 0, sie: 0 },
						read: Date.now()
					});
					for (const [k, v] of Object.entries(g)) headers.set(k, v);
					headers.set('og-key-granted', e.key!);
					headers.set('vary', keyed_vary(null));
					headers.set('cache-control', 'public, max-age=0, s-maxage=60');
				} else headers.set('cache-control', 'private, no-store');
				return new Response(`bucket ${parity(id)}`, { headers });
			}) satisfies FetchOrigin
		});
	});
	afterAll(() => emu?.close());

	const ask = async (cookie: string, path = '/b') => {
		const res = await emu.fetch(path, { headers: { cookie } });
		const body = await res.text();
		await emu.settled();
		return { res, body };
	};

	it('a first visit is minted at the edge, and origin is sent the minted id as a returning visitor', async () => {
		// a minted visitor's bucket kept by an earlier test would be a hit that never reaches origin
		emu.store.purge();
		// a first visit teaches the edge the bucket node; the next first visit mints
		await ask('');
		const { res } = await ask('');
		const set = res.headers.getSetCookie();
		expect(set.some((c) => c.startsWith('og-vid='))).toBe(true);
		const id = /^og-vid=([^;]+)/.exec(set.find((c) => c.startsWith('og-vid='))!)![1]!;
		expect(seen.at(-1)!.cookie).toContain(`og-vid=${id}`);
	});

	it('an edge-minted cookie is never in a cached copy', async () => {
		await ask('');
		await ask('');
		const kept = emu.store.entries();
		expect(kept.length).toBeGreaterThan(0);
		for (const [, k] of kept)
			expect(k.headers.some(([n]) => n.toLowerCase() === 'set-cookie')).toBe(false);
	});

	it("a visitor with an og-vid is served the edge's copy for their bucket", async () => {
		await ask('og-vid=aaaaaaaaaaaa');
		const { res, body } = await ask('og-vid=aaaaaaaaaaaa');
		expect(res.headers.get('x-og-emulator')).toBe('hit');
		expect(body).toBe(`bucket ${parity('aaaaaaaaaaaa')}`);
		const other = await ask('og-vid=bbbbbbbbbbbb');
		expect(other.body).toBe(`bucket ${parity('bbbbbbbbbbbb')}`);
	});

	it('the edge writes one record per request, its rid the one origin read', async () => {
		const before = emu.logs().length;
		// a resource origin keeps no copy of: it reaches origin
		await ask('og-vid=cccccccccccc', '/b?r=1');
		const lines = emu.logs().slice(before);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain(`rid=${seen.at(-1)!.rid}`);
	});

	it('a request to the proved origin that skipped the edge is unproven, and its og-key and og-rid are ignored', async () => {
		const port = Number(new URL(emu.originUrl).port);
		const before = seen.length;
		const res = await to_origin(
			new Request('https://origin.example.com/b', {
				headers: { 'og-key': 'l.%2Fb', 'og-rid': 'chosen' }
			}),
			port,
			TEST_EDGE_CERT.ca,
			null
		);
		await res.text();
		expect(seen.length).toBe(before + 1);
		expect(seen.at(-1)!.proven).toBe(false);
		expect(seen.at(-1)!.rid).toBeNull();
		expect(res.headers.get('cache-control')).toBe('private, no-store');
	});
});

describe("the CDN's own API under emulation", () => {
	const proof = mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' });
	const origin: FetchOrigin = async () => new Response('origin');
	/** A copy the emulated CDN keeps under `key`, tagged `tag` in `header`. */
	const keep = (emu: Emulator, key: string, header: string, tag: string) =>
		emu.store.put(key, new Response('kept', { headers: { [header]: tag } }), 60);

	it('a Cloudflare zone passes its check and purges by tag, from this process', async () => {
		const emu = await start_emulator({
			profile: 'cloudflare',
			edge: cloudflareEdge({ origin: 'https://localhost', programs: {} }),
			origin,
			cert: TEST_EDGE_CERT
		});
		try {
			const target = cloudflare({
				zoneId: 'zone',
				apiToken: 'token',
				site: emu.url,
				origin: 'localhost'
			});
			const checked = await target.check!(proof);
			expect(checked).toMatchObject({ ok: true });
			await keep(emu, 'https://k/1', 'cache-tag', 'og.r.one');
			await keep(emu, 'https://k/2', 'cache-tag', 'og.r.two');
			await target.purge({ tags: ['og.r.one'] });
			expect(emu.store.entries().map(([k]) => k)).toEqual(['https://k/2']);
		} finally {
			await emu.close();
		}
	});

	it('an Akamai property purges by tag through Fast Purge, from this process', async () => {
		const emu = await start_emulator({
			profile: 'akamai',
			edge: akamaiEdge({ tier: 'dynamic', endpoint: '/__ogygia__', programs: {} }),
			origin,
			cert: TEST_EDGE_CERT
		});
		try {
			const target = akamai({
				purge: { host: 'akab.example.com', clientToken: 'c', clientSecret: 's', accessToken: 'a' },
				tier: 'dynamic',
				maxFillMs: 30_000
			});
			await keep(emu, '/a l.1', 'edge-cache-tag', 'og.r.one');
			await keep(emu, '/b l.1', 'edge-cache-tag', 'og.r.two');
			await target.purge({ tags: ['og.r.one'] });
			expect(emu.store.entries().map(([k]) => k)).toEqual(['/b l.1']);
		} finally {
			await emu.close();
		}
	});

	it('a purge not signed as EdgeGrid signs is refused, and purges nothing', async () => {
		const emu = await start_emulator({
			profile: 'akamai',
			edge: akamaiEdge({ tier: 'dynamic', endpoint: '/__ogygia__', programs: {} }),
			origin,
			cert: TEST_EDGE_CERT
		});
		try {
			await keep(emu, '/a l.1', 'edge-cache-tag', 't');
			const res = await fetch('https://akab.example.com/ccu/v3/invalidate/tag/production', {
				method: 'POST',
				headers: { authorization: 'EG1-HMAC-SHA256 forged', 'content-type': 'application/json' },
				body: JSON.stringify({ objects: ['t'] })
			});
			expect(res.status).toBe(403);
			expect(emu.store.entries()).toHaveLength(1);
		} finally {
			await emu.close();
		}
	});

	it('a CloudFront distribution passes its check, takes KeyValueStore writes and purges by #tag path', async () => {
		const emu = await start_emulator({
			profile: 'cloudfront',
			edge: cloudfrontFunction({ event: 'viewer-request', app: 'app' }),
			origin,
			cert: TEST_EDGE_CERT
		});
		try {
			const target = cloudfront({
				distributionId: 'E1',
				credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
				behaviors: ['*'],
				tagHeader: 'x-og-cache-tag',
				kvsArn: 'arn:aws:cloudfront::123456789012:key-value-store/emu',
				lease: SHARED_LEASE
			});
			expect(await target.check!(proof)).toMatchObject({
				ok: true,
				derived: { maxFillMs: 30_000 }
			});
			await target.publish!([{ put: 'k1', value: 'v1' }]);
			await target.publish!([{ put: 'k2', value: 'v2' }, { delete: 'k1' }]);
			expect([...emu.kvs]).toEqual([['k2', 'v2']]);
			const listed: string[] = [];
			for await (const k of target.list!('k')) listed.push(k);
			expect(listed).toEqual(['k2']);
			await keep(emu, '/a l.1', 'x-og-cache-tag', 'og.r.one');
			await keep(emu, '/fr/b l.1', 'x-og-cache-tag', 'og.r.two');
			await target.purge({ tags: ['og.r.one'] });
			expect(emu.store.entries().map(([k]) => k)).toEqual(['/fr/b l.1']);
			await target.purge({ prefix: '/fr', host: 'localhost' });
			expect(emu.store.entries()).toEqual([]);
		} finally {
			await emu.close();
		}
	});

	it('a second emulator with an edge half is refused while one runs', async () => {
		const emu = await start_emulator({
			profile: 'akamai',
			edge: akamaiEdge({ tier: 'dynamic', endpoint: '/__ogygia__', programs: {} }),
			origin,
			cert: TEST_EDGE_CERT
		});
		try {
			await expect(
				start_emulator({
					profile: 'cloudfront',
					edge: cloudfrontFunction({ event: 'viewer-request', app: 'app' }),
					origin,
					cert: TEST_EDGE_CERT
				})
			).rejects.toThrow(/another emulator \(akamai\)/);
		} finally {
			await emu.close();
		}
	});
});

describe('an in-realm Cloudflare edge and this process’s console', () => {
	it("passes this process's own console lines through, and keeps only og1 records as log lines", async () => {
		const emu = await start_emulator({
			profile: 'cloudflare',
			edge: cloudflareEdge({ origin: 'https://localhost', programs: {} }),
			origin: async () => new Response('origin'),
			cert: TEST_EDGE_CERT
		});
		try {
			expect(() => console.log('a line of this process')).not.toThrow();
			console.log('og1&rid=x&kind=page');
			expect(emu.logs()).toEqual(['og1&rid=x&kind=page']);
		} finally {
			await emu.close();
		}
	});
});

describe('a request with a body, through an emulated CDN', () => {
	/** An origin that answers with what it was sent, kept a minute by any CDN that keeps it. */
	const echo: FetchOrigin = async (request) =>
		new Response(await request.text(), {
			headers: { 'cache-control': 'public, max-age=60', 'edge-control': 'max-age=60' }
		});
	const edges = {
		akamai: () => akamaiEdge({ tier: 'dynamic', endpoint: '/__ogygia__', programs: {} }),
		cloudfront: () => cloudfrontFunction({ event: 'viewer-request', app: 'app' })
	} as const;

	it.each(['akamai', 'cloudfront'] as const)(
		"%s: a POST's body reaches origin, and its answer is never kept",
		async (profile) => {
			const emu = await start_emulator({
				profile,
				edge: edges[profile](),
				origin: echo,
				cert: TEST_EDGE_CERT
			});
			try {
				const post = (body: string) =>
					fetch(`${emu.url}/hook`, {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body,
						signal: AbortSignal.timeout(5_000)
					});
				const first = await post('{"n":1}');
				expect(await first.text()).toBe('{"n":1}');
				const second = await post('{"n":2}');
				expect(await second.text()).toBe('{"n":2}');
				expect(second.headers.get('x-og-emulator')).toBe('miss');
			} finally {
				await emu.close();
			}
		}
	);
});

describe('a page the Cloudflare edge keeps, as the browser gets it', () => {
	it('a hit carries the cache-control origin sent, never how long the edge keeps its copy', async () => {
		const proof = mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' });
		const emu = await start_emulator({
			profile: 'cloudflare',
			edge: cloudflareEdge({ origin: 'https://origin.example.com', programs: {} }),
			cert: TEST_EDGE_CERT,
			origin: (async (request: Request, platform: Parameters<FetchOrigin>[1]) => {
				const e = read_edge_headers(
					(n) => request.headers.get(n),
					proof.prove(request, platform).ok
				);
				const headers = new Headers({
					'content-type': 'text/html',
					'cache-control': 'public, s-maxage=60'
				});
				if ((await prove_key(e.key, { resource: '/u', walk: [], hashes: [] })).ok) {
					const g = CLOUDFLARE.grant({
						resource: { host: 'example.com', path: '/u' } as never,
						until: Infinity,
						tags: ['og.r.u'],
						node: false,
						esi: false,
						aging: 'read',
						life: { ttl: 60, swr: 0, sie: 0 },
						read: Date.now()
					});
					for (const [k, v] of Object.entries(g)) headers.set(k, v);
					headers.set('og-key-granted', e.key!);
				}
				return new Response('u', { headers });
			}) satisfies FetchOrigin
		});
		try {
			const visit = async () => {
				const res = await emu.fetch('/u');
				await res.text();
				await emu.settled();
				return res;
			};
			const first = await visit();
			expect(first.headers.get('x-og-emulator')).toBe('miss');
			const hit = await visit();
			expect(hit.headers.get('x-og-emulator')).toBe('hit');
			expect(hit.headers.get('cache-control')).toBe('public, s-maxage=60');
		} finally {
			await emu.close();
		}
	});
});

describe('an emulator that cannot run as asked', () => {
	const origin: FetchOrigin = async () => new Response('origin');
	const akamai_edge = () => akamaiEdge({ tier: 'dynamic', endpoint: '/__ogygia__', programs: {} });

	it("an edge that is not its platform's shape fails the start, naming the shape", async () => {
		const start = (profile: 'cloudflare' | 'akamai' | 'cloudfront') =>
			start_emulator({ profile, edge: {}, origin, cert: TEST_EDGE_CERT });
		await expect(start('cloudflare')).rejects.toThrow(/a Cloudflare edge is a Worker module/);
		await expect(start('akamai')).rejects.toThrow(/an Akamai edge is an EdgeWorker/);
		await expect(start('cloudfront')).rejects.toThrow(/a CloudFront edge is/);
	});

	it("an emulator whose port is taken fails its start, and gives this process's globals back", async () => {
		const taken = createServer();
		await new Promise<void>((r) => taken.listen(0, '127.0.0.1', r));
		const port = (taken.address() as AddressInfo).port;
		try {
			await expect(
				start_emulator(
					{ profile: 'akamai', edge: akamai_edge(), origin, cert: TEST_EDGE_CERT },
					port
				)
			).rejects.toThrow(/EADDRINUSE/);
			const next = await start_emulator({
				profile: 'akamai',
				edge: akamai_edge(),
				origin,
				cert: TEST_EDGE_CERT
			});
			await next.close();
		} finally {
			await new Promise((r) => taken.close(r));
		}
	});

	it('an emulator whose port is taken leaves no server of its own listening', async () => {
		const made = vi.spyOn(https, 'createServer');
		const taken = createServer();
		await new Promise<void>((r) => taken.listen(0, '127.0.0.1', r));
		const port = (taken.address() as AddressInfo).port;
		try {
			await expect(
				start_emulator(
					{ profile: 'akamai', edge: akamai_edge(), origin, cert: TEST_EDGE_CERT },
					port
				)
			).rejects.toThrow(/EADDRINUSE/);
			const origins = made.mock.results.map((r) => r.value as https.Server);
			expect(origins).toHaveLength(1);
			expect(origins.map((s) => s.listening)).toEqual([false]);
		} finally {
			made.mockRestore();
			await new Promise((r) => taken.close(r));
		}
	});

	it('an edge that throws is answered 502, and said', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const emu = await start_emulator({
			profile: 'cloudflare',
			edge: `export default { async fetch() { throw new Error('edge broke'); } }`,
			origin,
			cert: TEST_EDGE_CERT
		});
		try {
			const res = await fetch(`${emu.url}/p`);
			await res.text();
			expect(res.status).toBe(502);
			expect(errors.mock.calls.map((c) => String(c[0]))).toContain('emulate: the edge failed');
		} finally {
			await emu.close();
			errors.mockRestore();
		}
	});

	it('an origin handler that throws is answered 500, and said', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const emu = await start_emulator({
			profile: 'akamai',
			edge: akamai_edge(),
			origin: async () => {
				throw new Error('origin broke');
			},
			cert: TEST_EDGE_CERT
		});
		try {
			const port = Number(new URL(emu.originUrl).port);
			const res = await to_origin(
				new Request('https://origin.example.com/p'),
				port,
				TEST_EDGE_CERT.ca,
				null
			);
			await res.text();
			expect(res.status).toBe(500);
			expect(errors.mock.calls.map((c) => String(c[0]))).toContain(
				'emulate: the origin handler threw'
			);
		} finally {
			await emu.close();
			errors.mockRestore();
		}
	});

	it('an answer with no body reaches the client as it is, with nothing said', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const emu = await start_emulator({
			profile: 'akamai',
			edge: akamai_edge(),
			origin: async () => new Response(null, { status: 204 }),
			cert: TEST_EDGE_CERT
		});
		try {
			const res = await fetch(`${emu.url}/p`, { signal: AbortSignal.timeout(5_000) });
			expect(res.status).toBe(204);
			expect(await res.text()).toBe('');
			expect(errors).not.toHaveBeenCalled();
		} finally {
			await emu.close();
			errors.mockRestore();
		}
	});

	it('a request to an origin that is not listening, or whose body fails, fails to_origin', async () => {
		const closed = createServer();
		await new Promise<void>((r) => closed.listen(0, r));
		const port = (closed.address() as AddressInfo).port;
		await new Promise((r) => closed.close(r));
		await expect(
			to_origin(new Request('https://origin.example.com/p'), port, TEST_EDGE_CERT.ca, null)
		).rejects.toThrow(/ECONNREFUSED/);
		const emu = await start_emulator({
			profile: 'akamai',
			edge: akamai_edge(),
			origin: (async (request: Request) => new Response(await request.text())) as FetchOrigin,
			cert: TEST_EDGE_CERT
		});
		try {
			const body = new ReadableStream<Uint8Array>({
				pull(c) {
					c.error(new Error('body broke'));
				}
			});
			const request = new Request('https://origin.example.com/p', {
				method: 'POST',
				body,
				duplex: 'half'
			} as RequestInit);
			await expect(
				to_origin(request, Number(new URL(emu.originUrl).port), TEST_EDGE_CERT.ca, null)
			).rejects.toThrow(/body broke/);
		} finally {
			await emu.close();
		}
	});

	it('emulate() that cannot start says so, and sets a failing exit code', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		const before = process.exitCode;
		try {
			emulate({ profile: 'cloudflare', edge: {}, origin, cert: TEST_EDGE_CERT }).listen(0);
			await vi.waitFor(() => expect(process.exitCode).toBe(1));
			expect(String(errors.mock.calls[0]?.[0])).toContain('could not start on port 0');
		} finally {
			process.exitCode = before;
			errors.mockRestore();
		}
	});
});

describe('the differential, given what it cannot compare', () => {
	it('with no varies, or a vary no owner covers, fails where it is called, naming the fix', () => {
		expect(() => differential({ owners: [], programs: {}, seed: 1, n: 1 })).toThrow(
			/pass `varies`/
		);
		expect(() =>
			differential({ owners: [{ prefix: 'c:' }], programs: {}, varies: ['h:tier'], seed: 1, n: 1 })
		).toThrow(/no owner's prefix covers h:tier/);
	});
});

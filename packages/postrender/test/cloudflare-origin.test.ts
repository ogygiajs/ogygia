// The real Cloudflare half in front of the real origin (§7, §9, §12.2): what origin grants is what
// the half keeps, and when it is kept.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { DEFAULT_VID } from '../../core/src/server/request-model.ts';
import { source_hash } from '../../core/src/server/vary-member.ts';
import { memory } from '../src/backends/memory.ts';
import { cloudflare as cloudflare_half, learn } from '../src/edge/cloudflare-half.ts';
import { CLOUDFLARE_MAX_FILL_MS } from '../src/defaults.ts';
import { parseEdgeCache, serializeEdgeCache } from '../src/edge/wire.ts';
import { mtls } from '../src/mtls.ts';
import { postrender } from '../src/postrender.ts';
import { cloudflare as cloudflare_target } from '../src/targets/cloudflare.ts';
import type { EdgeTarget } from '../src/types.ts';
import { app, html_page } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const PIN = 'ab'.repeat(32);
const idle = async (n = 8) => {
	for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r));
};

const owner: VaryOwner = {
	prefix: 'c:',
	cookies: ['c'],
	recompute: (request) => /(?:^|;\s*)c=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1],
	carrier: () => ({ edge: [{ cookie: 'c' }] })
};

function site(o: { strip?: readonly string[]; query?: readonly string[] } = {}) {
	const target = {
		...cloudflare_target({
			zoneId: 'z',
			apiToken: 't',
			site: 'https://app.test',
			origin: 'app.test'
		}),
		purge: async () => {},
		check: async () => ({ ok: true })
	} as EdgeTarget;
	let renders = 0;
	const origin = app(
		{
			postrender: postrender({
				backend: memory({ maxBytes: 1 << 20 }),
				bus: { publish: async () => {}, subscribe() {} },
				edges: [target],
				edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } }),
				fresh: { ttl: 60 }
			}),
			vary: { owners: [ownerHandle(owner)], ...(o.query ? { query: [...o.query] } : {}) }
		},
		(event) => {
			// (the page varies on what the owner recomputed, as a page that asks its owner does)
			facts_of(event.request).reads.vary('c:x', 'a');
			renders++;
			return html_page(`c=a render ${renders}`);
		}
	);
	const kept = new Map<string, { status: number; headers: Headers; body: string }>();
	vi.stubGlobal('caches', {
		default: {
			match: async (url: string) => {
				const k = kept.get(url);
				return k ? new Response(k.body, { status: k.status, headers: k.headers }) : undefined;
			},
			put: async (url: string, res: Response) => {
				kept.set(url, {
					status: res.status,
					headers: new Headers(res.headers),
					body: await res.text()
				});
			},
			delete: async (url: string) => kept.delete(url)
		}
	});
	let asked = 0;
	vi.stubGlobal('fetch', async (request: Request) => {
		asked++;
		const headers: Record<string, string> = { 'x-cert': PIN };
		for (const [k, v] of request.headers) headers[k] = v;
		const got = await origin.serve(new URL(request.url).pathname, { headers });
		return new Response(got.body, got.response);
	});
	const half = cloudflare_half({
		origin: 'https://app.test',
		programs: {},
		...(o.strip ? { strip: o.strip } : {})
	});
	return {
		asked: () => asked,
		async get(cookie: string, path = '/p'): Promise<string> {
			const pending: Promise<unknown>[] = [];
			const res = await half.fetch(
				new Request(`https://app.test${path}`, { headers: { cookie, 'cf-ray': 'test' } }),
				{},
				{ waitUntil: (p: Promise<unknown>) => void pending.push(p) }
			);
			const body = await res.text();
			await idle();
			await Promise.all(pending);
			return body;
		}
	};
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('the Cloudflare half in front of origin', () => {
	it('a page origin grants under the walk the half took is kept, and the next visitor is served from the edge', async () => {
		const s = site();
		// the first visit teaches the half the page's node; the second is keyed by it
		await s.get('c=a');
		await s.get('c=a');
		const before = s.asked();
		const third = await s.get('c=a');
		expect(third).toContain('c=a');
		expect(s.asked(), 'origin was asked again').toBe(before);
	});

	it('a page under an edge that strips a query parameter the app lists is never kept at the edge, and origin says postrender_strip_conflict', async () => {
		const warned: string[] = [];
		vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => {
			warned.push(a.map(String).join(' '));
		});
		const s = site({ strip: ['page'], query: ['page'] });
		await s.get('c=a', '/p?page=2');
		await s.get('c=a', '/p?page=2');
		const before = s.asked();
		await s.get('c=a', '/p?page=2');
		expect(s.asked(), 'the edge kept a page keyed without its listed parameter').toBe(before + 1);
		expect(warned.filter((w) => w.includes('postrender_strip_conflict')).length).toBe(1);
	});
});

describe("the half's fill deadline", () => {
	const granted = () =>
		new Response('page', {
			headers: {
				'og-key-granted': 'l.%2Fp',
				'og-edge-cache': serializeEdgeCache({
					ttl: 600,
					swr: 0,
					sie: 0,
					until: Infinity,
					read: T0
				})
			}
		});

	it('a fill read before maxFillMs passed is kept', async () => {
		vi.setSystemTime(T0 + CLOUDFLARE_MAX_FILL_MS - 1);
		expect(await learn(granted(), 'https://app.test/p', 'l.%2Fp', 'app.test', T0)).not.toBeNull();
	});

	it('a fill that ends exactly maxFillMs after it started is not kept, so the second purge of an evict is never followed by a copy read before it', async () => {
		vi.setSystemTime(T0 + CLOUDFLARE_MAX_FILL_MS);
		expect(await learn(granted(), 'https://app.test/p', 'l.%2Fp', 'app.test', T0)).toBeNull();
	});
});

describe("origin's lookup of a varied page", () => {
	it("a varied page past its ttl is rendered and kept again: the lookup's own reads of the visitor are not the render's", async () => {
		const a = app(
			{
				postrender: postrender({
					backend: memory({ maxBytes: 1 << 20 }),
					header: true,
					fresh: { ttl: 30, swr: 0, sie: 30 }
				}),
				vary: { owners: [ownerHandle(owner)] }
			},
			(event) => {
				facts_of(event.request).reads.vary('c:x', 'a');
				return html_page('c=a');
			}
		);
		const first = await a.serve('/p', { headers: { cookie: 'c=a' } });
		await idle();
		vi.setSystemTime(T0 + 30_000);
		const again = await a.serve('/p', { headers: { cookie: 'c=a' } });
		expect(first.response.headers.get('x-ogygia-postrender')).toBe('stored');
		expect(again.response.headers.get('x-ogygia-postrender')).toBe('stored');
	});
});

describe("a page's life capped by what it read", () => {
	it('a page that reads a vary changing at a set time is kept at origin and granted to the edge only until then', async () => {
		const changes = T0 + 90_000;
		const target = {
			...cloudflare_target({
				zoneId: 'z',
				apiToken: 't',
				site: 'https://app.test',
				origin: 'app.test'
			}),
			purge: async () => {},
			check: async () => ({ ok: true })
		} as EdgeTarget;
		const a = app(
			{
				postrender: postrender({
					backend: memory({ maxBytes: 1 << 20 }),
					bus: { publish: async () => {}, subscribe() {} },
					header: true,
					fresh: { ttl: 600 },
					edges: [target],
					edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } })
				}),
				vary: { owners: [ownerHandle({ ...owner, changesAt: () => changes })] }
			},
			(event) => {
				facts_of(event.request).reads.vary('c:x', 'a');
				return html_page('c=a');
			}
		);
		// the edge's key covers the page's walk (`c:x` from the cookie `c`), as the half makes it
		const headers = {
			cookie: 'c=a',
			'x-cert': PIN,
			'og-key': `l.%2Fp&c%3Ax;x${source_hash('c:x', { edge: [{ cookie: 'c' }] }, DEFAULT_VID)}=a`
		};
		await a.serve('/p', { headers });
		await idle();
		const got = await a.serve('/p', { headers });
		expect(got.response.headers.get('x-ogygia-postrender')).toBe('hit');
		const field = got.response.headers.get('og-edge-cache');
		expect(parseEdgeCache(field)?.until, field ?? 'no og-edge-cache').toBe(changes);
	});
});

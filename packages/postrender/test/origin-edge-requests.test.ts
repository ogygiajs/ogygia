// Origin's side of an edge request (§9.4): node reads at the node URL and by `og-key`, and
// `og-chain` on a leaf answer to a proved request.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { unobserved } from '../../core/src/server/read-trace.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { postrender } from '../src/postrender.ts';
import { memory } from '../src/backends/memory.ts';
import { mtls } from '../src/mtls.ts';
import { parseChain } from '../src/edge/wire.ts';
import type { Bus, EdgeTarget } from '../src/types.ts';
import { app, html_page } from './harness.ts';

const T0 = Date.UTC(2026, 0, 1);
const PIN = 'ab'.repeat(32);
const PROVED = { 'x-cert': PIN };
const idle = async (n = 5) => {
	for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T0);
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const bus: Bus = { publish: async () => {}, subscribe() {} };

/** An edge that learns nodes from `og-chain` (Cloudflare's kind). */
const target = (nodes: 'put' | 'subrequest' = 'put', o: Partial<EdgeTarget> = {}): EdgeTarget =>
	({
		name: 'edge',
		caps: {
			nodes,
			tags: { header: 'cache-tag', max: 100, maxTagBytes: 1024, maxHeaderBytes: 16_000 },
			purge: { perCall: 100, perSecond: 100, latencyMs: 1 },
			maxFillMs: 1000,
			freshness: 'cache-control',
			stale: { sie: true, swr: 'none' },
			esi: 'none',
			views: 'log',
			prefixPurge: false
		},
		grant: () => ({ 'x-edge-grant': '1' }),
		purge: async () => {},
		...o
	}) as EdgeTarget;

/** The vary `x:v`, carried by the cookie `v`. */
const owner: VaryOwner = {
	prefix: 'x:',
	cookies: ['v'],
	recompute: (request) => /(?:^|;\s*)v=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1],
	carrier: () => ({ edge: [{ cookie: 'v' }] })
};

function site(
	nodes: 'put' | 'subrequest' = 'put',
	o: Partial<EdgeTarget> = {},
	query: readonly string[] = []
) {
	return app(
		{
			postrender: postrender({
				backend: memory({ maxBytes: 1 << 20 }),
				bus,
				header: true,
				edges: [target(nodes, o)],
				edgeOrigin: mtls({ pins: [PIN], via: { header: 'x-cert', format: 'sha256-hex' } })
			}),
			vary: { owners: [ownerHandle(owner)], query: [...query] }
		},
		(event) => {
			// (the owner's value, read as a flag reads it: unobserved, then noted with its value)
			const v = unobserved(() => owner.recompute!(event.request, 'x:v')) as string | undefined;
			if (v !== undefined) facts_of(event.request).reads.vary('x:v', v);
			return html_page(`v=${v}`);
		}
	);
}

const node_url = (key: string, path = '/p') =>
	`/__ogygia__/postrender/node?key=${encodeURIComponent(key)}&path=${encodeURIComponent(path)}`;

describe('origin answers an edge', () => {
	it('a proved node read answers the node origin holds, with its member, granted to the edge', async () => {
		const a = site('subrequest');
		await a.serve('/p', { headers: { cookie: 'v=a' } });
		await idle();
		const n = await a.serve(node_url('n.%2Fp'), { headers: PROVED });
		expect(n.response.status).toBe(204);
		expect(n.body).toBe('');
		expect(n.response.headers.get('og-node')).toBe('1');
		expect(n.response.headers.get('og-vary')).toMatch(/^"x:v";c="v";x="[0-9a-z]+"$/);
		expect(n.response.headers.get('x-edge-grant')).toBe('1');
		expect(n.response.headers.get('cache-control')).toMatch(/s-maxage=\d+/);
		expect(a.renders).toBe(1);
	});

	it('a node read reaching a leaf says so, and one where origin holds nothing is never cached', async () => {
		const a = site('subrequest');
		await a.serve('/p', { headers: { cookie: 'v=a' } });
		await idle();
		const hash = /x="([0-9a-z]+)"/.exec(
			(await a.serve(node_url('n.%2Fp'), { headers: PROVED })).response.headers.get('og-vary')!
		)![1];
		const leaf = await a.serve(node_url(`n.%2Fp&x%3Av;x${hash}=a`), { headers: PROVED });
		expect(leaf.response.headers.get('og-leaf')).toBe('1');
		const none = await a.serve(node_url('n.%2Fq', '/q'), { headers: PROVED });
		expect(none.response.status).toBe(204);
		expect(none.response.headers.get('og-node')).toBe('unknown');
		expect(none.response.headers.get('cache-control')).toMatch(/no-store/);
	});

	it('the node URL answers 404 without the edge proof, or when its query is not canonical', async () => {
		const a = site('subrequest');
		await a.serve('/p', { headers: { cookie: 'v=a' } });
		await idle();
		expect((await a.serve(node_url('n.%2Fp'))).response.status).toBe(404);
		const swapped = `/__ogygia__/postrender/node?path=%2Fp&key=${encodeURIComponent('n.%2Fp')}`;
		expect((await a.serve(swapped, { headers: PROVED })).response.status).toBe(404);
		const extra = `${node_url('n.%2Fp')}&z=1`;
		expect((await a.serve(extra, { headers: PROVED })).response.status).toBe(404);
		expect(a.renders).toBe(1);
	});

	it('a node read is never granted while the edge’s config check fails', async () => {
		const a = site('subrequest', {
			check: async () => ({
				ok: false,
				code: 'postrender_cloudflare_config_unsafe',
				detail: 'origin pull is off'
			})
		});
		await a.serve('/p', { headers: { cookie: 'v=a' } });
		await idle();
		const n = await a.serve(node_url('n.%2Fp'), { headers: PROVED });
		expect(n.response.status).toBe(204);
		expect(n.response.headers.get('og-node')).toBe('unknown');
		expect(n.response.headers.get('x-edge-grant')).toBeNull();
	});

	it('a node read by og-key is answered as at the node URL', async () => {
		const a = site('subrequest');
		await a.serve('/p', { headers: { cookie: 'v=a' } });
		await idle();
		const n = await a.serve('/p', { headers: { ...PROVED, 'og-key': 'n.%2Fp' } });
		expect(n.response.status).toBe(204);
		expect(n.response.headers.get('og-node')).toBe('1');
		expect(a.renders).toBe(1);
	});

	it('a node read by og-key from an edge that strips a listed query parameter is not granted', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const a = site('subrequest', {}, ['page']);
		await a.serve('/p', { headers: { cookie: 'v=a' } });
		await idle();
		const n = await a.serve('/p', {
			headers: { ...PROVED, 'og-key': 'n.%2Fp', 'og-strip': 'page' }
		});
		expect(n.response.status).toBe(204);
		expect(n.response.headers.get('og-node')).toBe('unknown');
		expect(n.response.headers.get('x-edge-grant')).toBeNull();
	});

	it('a leaf answer to a proved edge request carries og-chain naming origin\u2019s walk', async () => {
		const a = site('put');
		const first = await a.serve('/p', {
			headers: { ...PROVED, cookie: 'v=a', 'og-key': 'l.%2Fp' }
		});
		const chain = parseChain(first.response.headers.get('og-chain')!);
		expect(chain?.nodes.map((n) => [n.key, n.node.name])).toEqual([['n.%2Fp', 'x:v']]);
		expect(chain?.leaf).toMatch(/^n\.%2Fp&x%3Av;x[0-9a-z]+=a$/);
		await idle();
		const hit = await a.serve('/p', { headers: { ...PROVED, cookie: 'v=a', 'og-key': 'l.%2Fp' } });
		expect(hit.response.headers.get('og-chain')).toBe(first.response.headers.get('og-chain'));
	});

	it('no og-chain goes to an unproved request, or when no edge learns nodes from it', async () => {
		const plain = await site('put').serve('/p', { headers: { cookie: 'v=a', 'og-key': 'l.%2Fp' } });
		expect(plain.response.headers.has('og-chain')).toBe(false);
		const sub = await site('subrequest').serve('/p', {
			headers: { ...PROVED, cookie: 'v=a', 'og-key': 'l.%2Fp' }
		});
		expect(sub.response.headers.has('og-chain')).toBe(false);
	});
});

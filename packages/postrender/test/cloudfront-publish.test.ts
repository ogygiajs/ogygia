// A CloudFront app end to end (§8.3, §9.6): origin publishes the nodes its stored pages read, and
// the build pointer, to the KeyValueStore, and the generated CloudFront Function walks them.
import { version } from '$app/env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ownerHandle } from '../../core/src/plugin/owners.ts';
import { facts_of } from '../../core/src/plugin/facts.ts';
import { unobserved } from '../../core/src/server/read-trace.ts';
import type { VaryOwner } from '../../core/src/plugin/vary.ts';
import { memory } from '../src/backends/memory.ts';
import { cloudfrontFunction } from '../src/edge/cloudfront.ts';
import { MARKER_KEY } from '../src/deploy.ts';
import { kvs_keys } from '../src/kvs.ts';
import { mtls } from '../src/mtls.ts';
import { postrender, type Postrender } from '../src/postrender.ts';
import { build8 } from '../src/tags.ts';
import { cloudfront } from '../src/targets/cloudfront.ts';
import { TEST_EDGE_CERT } from '../src/testing/cert.ts';
import { start_emulator, type Emulator, type FetchOrigin } from '../src/testing/emulate.ts';
import type { Bus, EdgeTarget, KvOp } from '../src/types.ts';
import { app, html_page } from './harness.ts';

const APP = 'shop';
const KVS_ARN = 'arn:aws:cloudfront::123456789012:key-value-store/emu';

/** A store every process shares, as valkey would be (one process here: the caps say so). */
const shared = () => {
	const m = memory({ maxBytes: 1 << 20 });
	return { ...m, caps: { ...m.caps, shared: true, atomicCompare: true } };
};
const bus: Bus = { publish: async () => {}, subscribe() {} };

/** The vary `x:v`, carried by the cookie `v`. */
const owner: VaryOwner = {
	prefix: 'x:',
	cookies: ['v'],
	recompute: (request) => /(?:^|;\s*)v=([^;]*)/.exec(request.headers.get('cookie') ?? '')?.[1],
	carrier: () => ({ edge: [{ cookie: 'v' }] })
};

let emu: Emulator | null = null;
afterEach(async () => {
	await emu?.close();
	emu = null;
	vi.restoreAllMocks();
});

async function cloudfront_app(): Promise<{
	emu: Emulator;
	store: Postrender;
	keys: (string | null)[];
}> {
	const store = postrender({
		name: APP,
		backend: shared(),
		bus,
		edges: [
			cloudfront({
				distributionId: 'E1',
				credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
				behaviors: ['*'],
				tagHeader: 'x-og-cache-tag',
				kvsArn: KVS_ARN,
				lease: shared()
			})
		],
		edgeOrigin: mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' })
	});
	const site = app({ postrender: store, vary: { owners: [ownerHandle(owner)] } }, (event) => {
		const v = unobserved(() => owner.recompute!(event.request, 'x:v')) as string | undefined;
		if (v !== undefined) facts_of(event.request).reads.vary('x:v', v);
		return html_page(`v=${v}`);
	});
	const keys: (string | null)[] = [];
	const origin: FetchOrigin = async (request, platform) => {
		keys.push(request.headers.get('og-key'));
		const r = await site.serve(request.url, {
			headers: Object.fromEntries(request.headers),
			platform
		});
		return new Response(r.body, r.response);
	};
	emu = await start_emulator({
		profile: 'cloudfront',
		edge: {
			request: cloudfrontFunction({
				event: 'viewer-request',
				app: APP,
				kvsArn: KVS_ARN,
				routes: ['/p']
			}),
			response: cloudfrontFunction({ event: 'viewer-response', app: APP })
		},
		origin,
		cert: TEST_EDGE_CERT
	});
	return { emu, store, keys };
}

describe('a CloudFront app', () => {
	it("publishes a stored page's route nodes and its build pointer to the KeyValueStore, and the function walks them", async () => {
		const { emu, store, keys } = await cloudfront_app();
		const first = await emu.fetch('/p', { headers: { cookie: 'v=a' } });
		expect(await first.text()).toContain('<body>v=a</body>');
		expect(keys).toEqual(['l.%2Fp']);
		const b = build8(version);
		const host = new URL(emu.url).host;
		const root = await kvs_keys.route(APP, b, host, '/p', [], []);
		await vi.waitFor(() => {
			expect(emu.kvs.get(kvs_keys.pointer(APP))).toBe(b);
			expect(emu.kvs.get(root)).toMatch(/^"x:v";c="v";x="[0-9a-z]+"$/);
		});
		const hash = /x="([0-9a-z]+)"/.exec(emu.kvs.get(root)!)![1]!;
		await vi.waitFor(async () =>
			expect(emu.kvs.get(await kvs_keys.route(APP, b, host, '/p', [['x:v', 'a']], [hash]))).toBe(
				'leaf'
			)
		);
		await emu.fetch('/p', { headers: { cookie: 'v=b' } }).then((r) => r.text());
		expect(keys.at(-1)).toBe(`l.%2Fp&x%3Av;x${hash}=b`);
		const published = store.stats().published['cloudfront'];
		expect(published?.keys).toBeGreaterThanOrEqual(3);
		expect(published?.bytes).toBeGreaterThan(0);
	});
});

/** A CloudFront app whose KeyValueStore is a map in this process, with an ETag that moves on every
 *  write, and no emulator: for what needs the clock in a test's hands. */
function kv_app(o: { drainMs?: number } = {}) {
	const kv = new Map<string, string>();
	let etag = 0;
	const backend = shared();
	const target = {
		...cloudfront({
			distributionId: 'E1',
			credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
			behaviors: ['*'],
			tagHeader: 'x-og-cache-tag',
			kvsArn: KVS_ARN,
			lease: shared()
		}),
		describe: async () => ({ etag: String(etag), bytes: 0 }),
		update: async (ops: readonly KvOp[], at: string) => {
			if (at !== String(etag)) return 'stale' as const;
			for (const op of ops)
				if ('put' in op) kv.set(op.put, op.value);
				else kv.delete(op.delete);
			etag++;
			return 'ok' as const;
		},
		list: async function* (prefix: string) {
			yield* [...kv.keys()].filter((k) => k.startsWith(prefix));
		},
		purge: async () => {},
		check: async () => ({ ok: true }) as const
	} as EdgeTarget;
	const store = postrender({
		name: APP,
		backend,
		bus,
		edges: [target],
		edgeOrigin: mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' }),
		...(o.drainMs === undefined ? {} : { deployDrainMs: o.drainMs })
	});
	const site = app({ postrender: store, vary: { owners: [ownerHandle(owner)] } }, (event) => {
		const v = unobserved(() => owner.recompute!(event.request, 'x:v')) as string | undefined;
		if (v !== undefined) facts_of(event.request).reads.vary('x:v', v);
		return html_page(`v=${v}`);
	});
	return { kv, backend, site, store };
}

describe('a CloudFront app across a deploy', () => {
	it("sweeps the build before's nodes after the deploy drain, and again an hour later", async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		try {
			const { kv, backend, site } = kv_app({ drainMs: 60_000 });
			await backend.meta.put(
				MARKER_KEY,
				JSON.stringify({ build: 'before', previous: null, sources: {} }),
				{ ttl: 3600 }
			);
			const old = kvs_keys.nodes(APP, build8('before'));
			kv.set(`${old}r.one`, 'leaf');
			await site.serve('https://www.example.com/p', { headers: { cookie: 'v=a' } });
			await vi.advanceTimersByTimeAsync(10);
			expect(kv.get(kvs_keys.pointer(APP))).toBe(build8(version));
			expect(kv.has(`${old}r.one`)).toBe(true);
			await vi.advanceTimersByTimeAsync(60_000);
			expect([...kv.keys()].filter((k) => k.startsWith(old))).toEqual([]);
			// (an instance of the build before, still draining, publishes one more node)
			kv.set(`${old}r.two`, 'leaf');
			await vi.advanceTimersByTimeAsync(3_600_000);
			expect([...kv.keys()].filter((k) => k.startsWith(old))).toEqual([]);
			expect([...kv.keys()].some((k) => k.startsWith(kvs_keys.nodes(APP, build8(version))))).toBe(
				true
			);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('a CloudFront app that cannot publish', () => {
	it('a node key that cannot be made is said with postrender_publish_failed, and the page is still served', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(kvs_keys, 'route').mockRejectedValue(new Error('no digest here'));
		const { site, store } = kv_app();
		const r = await site.serve('https://www.example.com/p', { headers: { cookie: 'v=a' } });
		expect(r.body).toContain('v=a');
		await vi.waitFor(() =>
			expect(warn.mock.calls.flat().join(' ')).toContain('postrender_publish_failed')
		);
		// (the build pointer still goes)
		await vi.waitFor(() => expect(store.stats().published['cloudfront']?.keys).toBe(1));
	});

	it('a KV edge with no lease store of its own needs a shared, atomic backend for the lease', () => {
		const { lease: _, ...without_lease } = cloudfront({
			distributionId: 'E1',
			credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
			behaviors: ['*'],
			tagHeader: 'x-og-cache-tag',
			kvsArn: KVS_ARN,
			lease: shared()
		});
		expect(() =>
			postrender({
				backend: memory({ maxBytes: 1 << 20 }),
				bus,
				edges: [without_lease as EdgeTarget],
				edgeOrigin: mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' })
			})
		).toThrow(/publish lease store must be shared and atomic/);
	});
});

describe('a KV edge of your own', () => {
	it('gets its nodes and build pointer through its publish(), under the lease in its backend', async () => {
		// (a target of your own: no lease of its own, and no ETag reads and writes)
		const own: Record<string, unknown> = {
			...cloudfront({
				distributionId: 'E1',
				credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
				behaviors: ['*'],
				tagHeader: 'x-og-cache-tag',
				kvsArn: KVS_ARN,
				lease: shared()
			})
		};
		delete own.lease;
		delete own.describe;
		delete own.update;
		const sent: KvOp[] = [];
		const target = {
			...own,
			publish: async (ops: readonly KvOp[]) => void sent.push(...ops),
			list: async function* () {},
			purge: async () => {},
			check: async () => ({ ok: true }) as const
		} as unknown as EdgeTarget;
		const store = postrender({
			name: APP,
			backend: shared(),
			bus,
			edges: [target],
			edgeOrigin: mtls({ pins: [TEST_EDGE_CERT.pin], via: 'socket' })
		});
		const site = app({ postrender: store, vary: { owners: [ownerHandle(owner)] } }, (event) => {
			const v = unobserved(() => owner.recompute!(event.request, 'x:v')) as string | undefined;
			if (v !== undefined) facts_of(event.request).reads.vary('x:v', v);
			return html_page(`v=${v}`);
		});
		await site.serve('https://www.example.com/p', { headers: { cookie: 'v=a' } });
		await vi.waitFor(() =>
			expect(sent).toContainEqual({ put: kvs_keys.pointer(APP), value: build8(version) })
		);
		await vi.waitFor(() =>
			expect(sent.some((op) => 'put' in op && op.put.startsWith(`${APP}.n.`))).toBe(true)
		);
	});
});

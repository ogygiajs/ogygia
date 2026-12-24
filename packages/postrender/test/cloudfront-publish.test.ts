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
import { kvs_keys } from '../src/kvs.ts';
import { mtls } from '../src/mtls.ts';
import { postrender, type Postrender } from '../src/postrender.ts';
import { build8 } from '../src/tags.ts';
import { cloudfront } from '../src/targets/cloudfront.ts';
import { TEST_EDGE_CERT } from '../src/testing/cert.ts';
import { start_emulator, type Emulator, type FetchOrigin } from '../src/testing/emulate.ts';
import type { Bus } from '../src/types.ts';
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

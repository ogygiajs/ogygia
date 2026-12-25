import { dedent } from '@ogygia/core/contract';
import { afterEach, expect, it, vi } from 'vitest';
import { memory } from '../src/backends/memory.ts';
import { defineEdge } from '../src/define-edge.ts';
import { akamai } from '../src/targets/akamai.ts';
import { cloudflare } from '../src/targets/cloudflare.ts';
import { cloudfront, kvs_endpoint } from '../src/targets/cloudfront.ts';
import { pem_cert } from '../src/targets/pem.ts';
import { workers_cache } from '../src/targets/workers-cache.ts';
import { TEST_EDGE_CERT } from '../src/testing/cert.ts';
import { EdgeStore } from '../src/testing/edge-store.ts';
import { vendor_api } from '../src/testing/vendor-api.ts';

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Stubs `fetch` with `answer`; every request it was asked, in order. */
function stub_fetch(answer: (request: Request) => Promise<Response>): Request[] {
	const asked: Request[] = [];
	vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
		const request = new Request(input, init);
		asked.push(request.clone());
		return answer(request);
	});
	return asked;
}

it("an Akamai purge of the app's or a build's tag also purges the CP code; a resource tag does not", async () => {
	const asked = stub_fetch(async () => Response.json({ httpStatus: 201 }, { status: 201 }));
	const target = akamai({
		purge: { host: 'akab.example.com', clientToken: 'c', clientSecret: 's', accessToken: 'a' },
		tier: 'dynamic',
		cpCode: 42,
		maxFillMs: 30_000
	});
	const paths = async (tags: string[]) => {
		asked.length = 0;
		await target.purge({ tags });
		return asked.map((r) => new URL(r.url).pathname);
	};
	expect(await paths(['og.r.one'])).toEqual(['/ccu/v3/invalidate/tag/production']);
	expect(await paths(['og.o.app'])).toEqual([
		'/ccu/v3/invalidate/tag/production',
		'/ccu/v3/invalidate/cpcode/production'
	]);
	expect(await paths(['og.b.12345678'])).toContain('/ccu/v3/invalidate/cpcode/production');
});

it('the Cloudflare target counts a purge as landed 5 s after it is sent', () => {
	const target = cloudflare({
		zoneId: 'z',
		apiToken: 't',
		site: 'https://a.test',
		origin: 'a.test'
	});
	expect(target.caps.purge.latencyMs).toBe(5_000);
});

it('a Workers Cache purge goes to the purge hostname with no credential of its own', async () => {
	const asked = stub_fetch(async () => new Response(null, { status: 204 }));
	await workers_cache({
		purgeOrigin: 'https://purge.example.com',
		endpoint: '/__ogygia__'
	}).purge({ tags: ['og.r.one'] });
	expect(asked).toHaveLength(1);
	expect(asked[0]!.url).toBe('https://purge.example.com/__ogygia__/postrender/purge');
	expect(asked[0]!.headers.get('authorization')).toBeNull();
	expect(await asked[0]!.json()).toEqual({ tags: ['og.r.one'] });
});

const local = memory({ maxBytes: 1 << 20 });
const LEASE = { ...local, caps: { ...local.caps, shared: true, atomicCompare: true } };
const cloudfront_options = () => ({
	distributionId: 'E1',
	credentials: { accessKeyId: 'AKID', secretAccessKey: 'secret' },
	behaviors: ['*'],
	tagHeader: 'x-og-cache-tag',
	kvsArn: 'arn:aws:cloudfront::123456789012:key-value-store/emu',
	lease: LEASE
});
const cloudfront_target = () => cloudfront(cloudfront_options());

/** The emulated CloudFront API, with `edit` given each answer to change. */
function emulated_cloudfront(
	edit: (request: Request, res: Response) => Promise<Response> = async (_q, r) => r
): Request[] {
	const api = vendor_api('cloudfront', {
		store: new EdgeStore(() => Date.now(), 'x-og-cache-tag'),
		kvs: new Map(),
		cert: TEST_EDGE_CERT,
		host: async () => 'localhost:1'
	})!;
	return stub_fetch(async (request) => {
		const res = await (api(request.clone()) ??
			Promise.resolve(new Response(null, { status: 599 })));
		return edit(request, res);
	});
}

const PROOF = { pins: [TEST_EDGE_CERT.pin] } as never;

it('a CloudFront check refuses a behaviour to the proved origin that does not run both viewer functions', async () => {
	emulated_cloudfront(async (request, res) =>
		request.url.endsWith('/config')
			? new Response(
					(await res.text()).replace(
						'<FunctionAssociation><EventType>viewer-response</EventType></FunctionAssociation>',
						''
					)
				)
			: res
	);
	expect(await cloudfront_target().check!(PROOF)).toMatchObject({
		ok: false,
		detail: expect.stringContaining('FunctionAssociations')
	});
});

it('a CloudFront target grants nothing a fill could outlive until its check derived maxFillMs', async () => {
	emulated_cloudfront();
	const target = cloudfront_target();
	expect(target.caps.maxFillMs).toBe(1);
	expect(await target.check!(PROOF)).toMatchObject({ ok: true });
	expect(target.caps.maxFillMs).toBe(30_000);
});

it('a CloudFront check asks ACM in us-east-1 for the origin certificate, and is unchecked when ACM gives none that parses', async () => {
	const asked = emulated_cloudfront(async (request, res) =>
		new URL(request.url).host.startsWith('acm.') ? Response.json({ Certificate: 'nope' }) : res
	);
	expect(await cloudfront_target().check!(PROOF)).toMatchObject({
		ok: false,
		code: 'postrender_cloudfront_config_unchecked'
	});
	expect(asked.some((r) => new URL(r.url).host === 'acm.us-east-1.amazonaws.com')).toBe(true);
});

it('a CloudFront publish reads the ETag again after each 409, and gives the batch back after five', async () => {
	let refusals = 0;
	const asked = emulated_cloudfront(async (request, res) => {
		if (request.method === 'POST' && request.url.endsWith('/keys') && refusals > 0) {
			refusals--;
			return Response.json({ Message: 'the ETag moved' }, { status: 409 });
		}
		return res;
	});
	const target = cloudfront_target();
	const writes = () => asked.filter((r) => r.method === 'POST' && r.url.endsWith('/keys')).length;

	refusals = 2;
	await target.publish!([{ put: 'k', value: 'v' }]);
	expect(writes()).toBe(3);

	asked.length = 0;
	refusals = Infinity;
	await expect(target.publish!([{ put: 'k', value: 'v' }])).rejects.toMatchObject({
		status: 409
	});
	expect(writes()).toBe(5);
});

it('an edge whose caps cannot be right, or a kv edge with no publish or list, fails at definition, naming why', () => {
	const t = workers_cache({ purgeOrigin: 'https://purge.example.com', endpoint: '/__ogygia__' });
	expect(() => defineEdge({ ...t, caps: { ...t.caps, tags: { ...t.caps.tags, max: 0 } } })).toThrow(
		/caps\.tags\.max is 0[\s\S]*postrender_edge_caps_invalid/
	);
	expect(() => defineEdge({ ...t, caps: { ...t.caps, nodes: 'kv', kvBytes: 1_000 } })).toThrow(
		/a kv edge needs publish\(\) and list\(\)[\s\S]*postrender_edge_caps_invalid/
	);
});

it('a target with no prefix purge refuses one, naming caps.prefixPurge', async () => {
	const targets = [
		akamai({
			purge: { host: 'akab.example.com', clientToken: 'c', clientSecret: 's', accessToken: 'a' },
			tier: 'dynamic',
			maxFillMs: 30_000
		}),
		cloudflare({ zoneId: 'z', apiToken: 't', site: 'https://a.test', origin: 'a.test' }),
		workers_cache({ purgeOrigin: 'https://purge.example.com', endpoint: '/__ogygia__' })
	];
	const asked = stub_fetch(async () => new Response(null, { status: 204 }));
	for (const t of targets) {
		expect(t.caps.prefixPurge).toBe(false);
		await expect(t.purge({ prefix: '/a/', host: 'a.test' })).rejects.toThrow(/no prefix purge/);
	}
	expect(asked).toHaveLength(0);
});

it('a Cloudflare zone whose AOP is off fails its check, naming the field', async () => {
	stub_fetch(async () => Response.json({ success: true, result: { enabled: false } }));
	const target = cloudflare({
		zoneId: 'z',
		apiToken: 't',
		site: 'https://a.test',
		origin: 'a.test'
	});
	expect(await target.check!(PROOF)).toEqual({
		ok: false,
		code: 'postrender_cloudflare_config_unsafe',
		detail: 'origin_tls_client_auth: zone-level AOP is off'
	});
});

it('the Workers Cache target is unverified, so its check never passes', async () => {
	const target = workers_cache({
		purgeOrigin: 'https://purge.example.com',
		endpoint: '/__ogygia__'
	});
	expect(await target.check!(PROOF)).toMatchObject({
		ok: false,
		code: 'postrender_target_unverified'
	});
});

it('a target API answer that is not ok fails with its status, even when its body cannot be read', async () => {
	stub_fetch(
		async () =>
			new Response(
				new ReadableStream({
					pull(c) {
						c.error(new Error('reset'));
					}
				}),
				{ status: 500 }
			)
	);
	const failed = await workers_cache({
		purgeOrigin: 'https://purge.example.com',
		endpoint: '/__ogygia__'
	})
		.purge({ tags: ['og.r.one'] })
		.catch((error: unknown) => error);
	expect(failed).toMatchObject({ name: 'TargetError', status: 500 });
	expect(String((failed as Error).message)).toContain('the body could not be read');
});

it('a certificate that does not parse has no pin', () => {
	const not_a_cert = dedent`
		-----BEGIN CERTIFICATE-----
		bm90IGEgY2VydA==
		-----END CERTIFICATE-----
	`;
	expect(pem_cert(not_a_cert)).toBeNull();
});

it('a CloudFront target needs a shared lease and a key-value-store ARN, and says which is wrong', () => {
	expect(() => cloudfront({ ...cloudfront_options(), lease: local })).toThrow(
		/postrender_kvs_needs_shared_lease/
	);
	expect(() => kvs_endpoint('arn:aws:s3:::bucket')).toThrow(/not a key-value-store ARN/);
});

it('a CloudFront key write the API refuses with anything but a 409 fails, never reads as stale', async () => {
	emulated_cloudfront(async (request, res) =>
		request.method === 'POST' && request.url.endsWith('/keys')
			? Response.json({ Message: 'throttled' }, { status: 503 })
			: res
	);
	await expect(
		cloudfront_target().update([{ put: 'k', value: 'v' }], 'etag')
	).rejects.toMatchObject({
		status: 503
	});
});

it('a CloudFront check is unchecked when the distribution config, or the origin certificate, cannot be read', async () => {
	emulated_cloudfront(async (request, res) =>
		request.url.endsWith('/config') ? new Response('denied', { status: 403 }) : res
	);
	expect(await cloudfront_target().check!(PROOF)).toMatchObject({
		ok: false,
		code: 'postrender_cloudfront_config_unchecked',
		detail: expect.stringContaining('403')
	});
	vi.unstubAllGlobals();
	emulated_cloudfront(async (request, res) =>
		new URL(request.url).host.startsWith('acm.') ? new Response('throttled', { status: 503 }) : res
	);
	expect(await cloudfront_target().check!(PROOF)).toMatchObject({
		ok: false,
		code: 'postrender_cloudfront_config_unchecked',
		detail: expect.stringContaining('acm:GetCertificate')
	});
});

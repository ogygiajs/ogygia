/**
 * The CDN's own API under `emulate()` (§24.2): what the origin half calls (purges, the config
 * check, KeyValueStore publication) answered in this process, against the emulated CDN's store.
 * The emulated CDN is set up the way each target's `check()` asks (§8, §10.3), so an app wired
 * with `mtls({ pins: [TEST_EDGE_CERT.pin] })` passes it:
 *
 * - Cloudflare: zone-level Authenticated Origin Pulls on with the test certificate, a Worker route
 *   over the emulator's own host, and a WAF rule guarding the origin hostname `localhost` (the
 *   name the emulator's origin certificate holds).
 * - Akamai: Fast Purge by tag and by CP code (its check is the release checklist).
 * - CloudFront: one distribution whose default behaviour runs both viewer functions, keys on
 *   `og-key`, logs every request in real time with `CLOUDFRONT_LOG_FIELDS`, and reaches an origin
 *   with origin mTLS (the test certificate, through ACM) and a 30 s completion timeout; tag
 *   invalidations by `#tag` paths; one KeyValueStore with ETags.
 *
 * Each request is answered by its wire shape (host and path), as the vendor's API is, once its
 * signature has the shape that API's signing gives (a Cloudflare token, EdgeGrid, SigV4, SigV4A);
 * the emulator holds no secret to check more. Anything else goes on to the network.
 */
import { CLOUDFRONT_LOG_FIELDS } from '../defaults.ts';
import type { TestCert } from './cert.ts';
import type { EdgeStore } from './edge-store.ts';

/** The distribution's origin completion timeout, in seconds: the target derives `maxFillMs`. */
const CLOUDFRONT_COMPLETION_TIMEOUT_SEC = 30;
/** The origin hostname the emulated Cloudflare zone guards, as the origin certificate names it. */
const EMULATED_ORIGIN_HOST = 'localhost';

const CF_ZONE_RE = /^\/client\/v4\/zones\/([^/]+)\/(.+)$/;
const AKAMAI_PURGE_RE = /^\/ccu\/v3\/invalidate\/(tag|cpcode)\/(production|staging)$/;
const CLOUDFRONT_API_RE = /^\/2020-05-31\/(.+)$/;
const KVS_HOST_RE = /^\d{12}\.cloudfront-kvs\.global\.api\.aws$/;
const KVS_PATH_RE = /^\/key-value-stores\/[^/]+(\/keys)?$/;
const PATH_ITEM_RE = /<Path>([^<]*)<\/Path>/g;
// Each API's signature, checked for its structure (the emulator holds no account's secret)
const BEARER_RE = /^Bearer \S+$/;
const EDGEGRID_RE =
	/^EG1-HMAC-SHA256 client_token=[^;]+;access_token=[^;]+;timestamp=\d{8}T\d\d:\d\d:\d\d\+0000;nonce=[0-9a-f-]{36};signature=[A-Za-z0-9+/=]+$/;
const SIGV4_RE =
	/^AWS4-HMAC-SHA256 Credential=[^/]+\/\d{8}\/us-east-1\/(cloudfront|acm)\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/;
const SIGV4A_RE =
	/^AWS4-ECDSA-P256-SHA256 Credential=[^/]+\/\d{8}\/cloudfront-keyvaluestore\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]+$/;

/** Answers a request to the CDN's API, or null when it is not one. */
export type VendorApi = (request: Request) => Promise<Response> | null;

export interface VendorWorld {
	readonly store: EdgeStore;
	readonly kvs: Map<string, string>;
	readonly cert: TestCert;
	/** The emulator's own host (`localhost:<port>`), once it listens. */
	readonly host: () => Promise<string>;
}

const xml = (body: string): Response =>
	new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
		headers: { 'content-type': 'text/xml' }
	});
/** The vendor's refusal of a request whose signature is not of its shape, or null. */
const unsigned = (request: Request, re: RegExp): Response | null =>
	re.test(request.headers.get('authorization') ?? '')
		? null
		: Response.json({ message: 'the request is not signed as this API signs' }, { status: 403 });

const unescape_xml = (s: string): string =>
	s
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&amp;/g, '&');

/** Cloudflare's zone API: the purge, and what `check()` reads. */
function cloudflare_api(w: VendorWorld): VendorApi {
	return (request) => {
		const url = new URL(request.url);
		if (url.host !== 'api.cloudflare.com') return null;
		const m = CF_ZONE_RE.exec(url.pathname);
		if (m === null) return null;
		const [, zone, rest] = m;
		const ok = (result: unknown) => Response.json({ success: true, errors: [], result });
		return (async () => {
			const refused = unsigned(request, BEARER_RE);
			if (refused !== null) return refused;
			switch (rest) {
				case 'purge_cache': {
					const { tags } = (await request.json()) as { tags?: string[] };
					w.store.purge(tags ?? []);
					return ok({ id: zone });
				}
				case 'origin_tls_client_auth/settings':
					return ok({ enabled: true });
				case 'origin_tls_client_auth':
					return ok([{ id: 'emulated', certificate: w.cert.cert.trim(), status: 'active' }]);
				case 'workers/routes':
					return ok([{ id: 'emulated', pattern: `${await w.host()}/*`, script: 'edge' }]);
				case 'rulesets/phases/http_request_firewall_custom/entrypoint':
					return ok({
						rules: [
							{
								action: 'block',
								expression: `(http.host eq "${EMULATED_ORIGIN_HOST}" and cf.worker.upstream_zone ne "${zone}")`
							}
						]
					});
				default:
					return Response.json(
						{ success: false, errors: [{ message: 'not emulated' }] },
						{
							status: 404
						}
					);
			}
		})();
	};
}

/** Akamai's Fast Purge (EdgeGrid-signed): by tag, and by CP code (everything). */
function akamai_api(w: VendorWorld): VendorApi {
	return (request) => {
		const url = new URL(request.url);
		const m = AKAMAI_PURGE_RE.exec(url.pathname);
		if (m === null || request.method !== 'POST') return null;
		return (async () => {
			const refused = unsigned(request, EDGEGRID_RE);
			if (refused !== null) return refused;
			const { objects } = (await request.json()) as { objects?: (string | number)[] };
			if (m[1] === 'tag') w.store.purge((objects ?? []).map(String));
			else w.store.purge();
			return Response.json({ httpStatus: 201, purgeId: 'emulated' }, { status: 201 });
		})();
	};
}

/** CloudFront's API, ACM's `GetCertificate`, and one KeyValueStore. */
function cloudfront_api(w: VendorWorld): VendorApi {
	let etag = 0;
	const config = `<DistributionConfig><ContinuousDeploymentPolicyId></ContinuousDeploymentPolicyId><Origins><Quantity>1</Quantity><Items><Origin><Id>origin</Id><DomainName>${EMULATED_ORIGIN_HOST}</DomainName><ResponseCompletionTimeout>${CLOUDFRONT_COMPLETION_TIMEOUT_SEC}</ResponseCompletionTimeout><OriginMtlsConfig><ClientCertificateArn>arn:aws:acm:us-east-1:000000000000:certificate/emulated</ClientCertificateArn></OriginMtlsConfig></Origin></Items></Origins><DefaultCacheBehavior><TargetOriginId>origin</TargetOriginId><CachePolicyId>emulated</CachePolicyId><RealtimeLogConfigArn>arn:aws:cloudfront::000000000000:realtime-log-config/emulated</RealtimeLogConfigArn><FunctionAssociations><Quantity>2</Quantity><Items><FunctionAssociation><EventType>viewer-request</EventType></FunctionAssociation><FunctionAssociation><EventType>viewer-response</EventType></FunctionAssociation></Items></FunctionAssociations></DefaultCacheBehavior></DistributionConfig>`;
	const policy = `<CachePolicy><CachePolicyConfig><MinTTL>0</MinTTL><ParametersInCacheKeyAndForwardedToOrigin><HeadersConfig><HeaderBehavior>whitelist</HeaderBehavior><Headers><Quantity>1</Quantity><Items><Name>og-key</Name></Items></Headers></HeadersConfig><CookiesConfig><CookieBehavior>none</CookieBehavior></CookiesConfig></ParametersInCacheKeyAndForwardedToOrigin></CachePolicyConfig></CachePolicy>`;
	const log = `<GetRealtimeLogConfigResult><RealtimeLogConfig><SamplingRate>100</SamplingRate><Fields>${CLOUDFRONT_LOG_FIELDS.map((f) => `<Field>${f}</Field>`).join('')}</Fields></RealtimeLogConfig></GetRealtimeLogConfigResult>`;

	const invalidate = async (request: Request): Promise<Response> => {
		const body = await request.text();
		const paths = [...body.matchAll(PATH_ITEM_RE)].map((m) => unescape_xml(m[1]!));
		const tags = paths.filter((p) => p.startsWith('#')).map((p) => p.slice(1));
		if (tags.length) w.store.purge(tags);
		for (const p of paths.filter((x) => !x.startsWith('#')))
			w.store.purge_paths(p.endsWith('*') ? p.slice(0, -1) : p, p.endsWith('*'));
		return xml(`<Invalidation><Id>emulated</Id><Status>InProgress</Status></Invalidation>`);
	};

	const kvs_bytes = (): number => {
		let n = 0;
		for (const [k, v] of w.kvs) n += k.length + v.length;
		return n;
	};
	const kvs = async (request: Request, keys: boolean): Promise<Response> => {
		const url = new URL(request.url);
		const tag = `"${etag}"`;
		if (!keys) return Response.json({ TotalSizeInBytes: kvs_bytes() }, { headers: { etag: tag } });
		if (request.method === 'GET') {
			const all = [...w.kvs.keys()].sort();
			const max = Number(url.searchParams.get('MaxResults') ?? 50);
			const from = Number(url.searchParams.get('NextToken') ?? 0);
			const page = all.slice(from, from + max);
			return Response.json({
				Items: page.map((Key) => ({ Key, Value: w.kvs.get(Key) })),
				...(from + max < all.length ? { NextToken: String(from + max) } : {})
			});
		}
		if (request.headers.get('if-match') !== tag)
			return Response.json({ Message: 'the ETag moved' }, { status: 409 });
		const { Puts, Deletes } = (await request.json()) as {
			Puts?: { Key: string; Value: string }[];
			Deletes?: { Key: string }[];
		};
		for (const p of Puts ?? []) w.kvs.set(p.Key, p.Value);
		for (const d of Deletes ?? []) w.kvs.delete(d.Key);
		etag++;
		return Response.json({ ETag: `"${etag}"`, TotalSizeInBytes: kvs_bytes() });
	};

	return (request) => {
		const url = new URL(request.url);
		if (url.host === 'acm.us-east-1.amazonaws.com')
			return Promise.resolve(
				unsigned(request, SIGV4_RE) ?? Response.json({ Certificate: w.cert.cert.trim() })
			);
		if (KVS_HOST_RE.test(url.host)) {
			const m = KVS_PATH_RE.exec(url.pathname);
			if (m === null) return null;
			return Promise.resolve(unsigned(request, SIGV4A_RE)).then(
				(refused) => refused ?? kvs(request, m[1] !== undefined)
			);
		}
		if (url.host !== 'cloudfront.amazonaws.com') return null;
		const rest = CLOUDFRONT_API_RE.exec(url.pathname)?.[1];
		if (rest === undefined) return null;
		const refused = unsigned(request, SIGV4_RE);
		if (refused !== null) return Promise.resolve(refused);
		if (rest.endsWith('/invalidation') && request.method === 'POST') return invalidate(request);
		if (rest.startsWith('distribution/') && rest.endsWith('/config'))
			return Promise.resolve(xml(config));
		if (rest.startsWith('cache-policy/')) return Promise.resolve(xml(policy));
		if (rest === 'get-realtime-log-config/') return Promise.resolve(xml(log));
		return null;
	};
}

/** The API of the CDN `profile` stands for, or null for a profile with no edge half. */
export function vendor_api(profile: string, w: VendorWorld): VendorApi | null {
	switch (profile) {
		case 'cloudflare':
		case 'cloudflare-workers-cache':
			return cloudflare_api(w);
		case 'akamai':
			return akamai_api(w);
		case 'cloudfront':
			return cloudfront_api(w);
		default:
			return null;
	}
}

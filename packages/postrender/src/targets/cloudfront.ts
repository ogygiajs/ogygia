/**
 * `cloudfront({ distributionId, credentials, behaviors, tagHeader, kvsArn, lease, kvBytes? })`
 * (§8.3, §9.6, §11.2), the origin half from `@ogygia/postrender/cloudfront`: the tag header per
 * grant, tag and wildcard invalidations, KeyValueStore publication (`publish`, `list`; the ETag
 * CAS is here, the lease and the outbox in `kvs.ts`), and the distribution check, which derives
 * `maxFillMs` from the origin's response completion timeout. AWS credentials stay at origin.
 */
import { clock, random } from '@ogygia/machine';
import { defineEdge } from '../define-edge.ts';
import { OgygiaError } from '../messages.ts';
import type { Backend, EdgeCheck, EdgeProof, EdgeTarget, KvOp } from '../types.ts';
import { sigv4, sigv4a, type AwsCredentials } from './aws.ts';
import { call, TargetError } from './http.ts';
import { pem_cert } from './pem.ts';
import { CLOUDFRONT_LOG_FIELDS } from '../defaults.ts';
import { cloudfront_log } from '../views.ts';

import { KVS_STORE_BYTES, type KvsState } from './kvs-limits.ts';

const API_VERSION = '2020-05-31';
const CF_HOST = 'cloudfront.amazonaws.com';
/** How many times one `publish` re-reads the ETag after a 409 before it gives the batch back to
 *  its outbox. */
const ETAG_RETRIES = 5;

export interface CloudfrontTargetOptions {
	readonly distributionId: string;
	readonly credentials: AwsCredentials;
	/** The cache behaviours (path patterns; `*` is the default) the page store grants through. */
	readonly behaviors: readonly string[];
	/** The response header the distribution's tag configuration reads. */
	readonly tagHeader: string;
	readonly kvsArn: string;
	/** Where the publish lease lives (its `meta`): shared and atomic, and the same in every region. */
	readonly lease: Backend<unknown>;
	readonly kvBytes?: number;
	/** The real-time log configuration's fields, in its order: the views receiver reads each line
	 *  by them. Default `CLOUDFRONT_LOG_FIELDS`; `check()` refuses a configuration that differs. */
	readonly logFields?: readonly string[];
}

/** The KVS endpoint for an ARN (`<account>.cloudfront-kvs.global.api.aws`; UNVERIFIED, §24.5). */
export function kvs_endpoint(arn: string): string {
	const account = /^arn:aws:cloudfront::(\d{12}):key-value-store\//.exec(arn)?.[1];
	if (account === undefined) throw new TypeError(`cloudfront: ${arn} is not a key-value-store ARN`);
	return `https://${account}.cloudfront-kvs.global.api.aws/key-value-stores/${encodeURIComponent(arn)}`;
}

const xml_escape = (s: string): string =>
	s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The first `<name>…</name>` in `xml`, or undefined. */
export const xml_text = (xml: string, name: string): string | undefined =>
	new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1];
/** Every `<name>…</name>` block in `xml`. */
export const xml_blocks = (xml: string, name: string): string[] =>
	[...xml.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'g'))].map((m) => m[1]!);

export function cloudfront(o: CloudfrontTargetOptions): EdgeTarget<'cache-control'> & {
	/** The store's ETag and size (`DescribeKeyValueStore`). */
	describe(): Promise<KvsState>;
	/** One `UpdateKeys` with `If-Match`: 'stale' on a 409. */
	update(ops: readonly KvOp[], etag: string): Promise<'ok' | 'stale'>;
	readonly lease: Backend<unknown>;
} {
	if (!o.lease.caps.shared || !o.lease.caps.atomicCompare)
		throw new OgygiaError('postrender_kvs_needs_shared_lease', { target: 'cloudfront' });
	const kvs = kvs_endpoint(o.kvsArn);
	let derived_fill_ms: number | undefined;

	const cf = async (
		method: string,
		path: string,
		body = '',
		headers: Record<string, string> = {}
	) => {
		const url = new URL(`https://${CF_HOST}/${API_VERSION}${path}`);
		const signed = sigv4(o.credentials, 'us-east-1', {
			method,
			url,
			headers,
			body,
			service: 'cloudfront',
			now: clock.wall()
		});
		return call(`cloudfront ${method} ${path}`, url, {
			method,
			headers: signed,
			...(body === '' ? {} : { body })
		});
	};
	const kv = async (
		method: string,
		path: string,
		body = '',
		headers: Record<string, string> = {}
	) => {
		const url = new URL(`${kvs}${path}`);
		const signed = sigv4a(o.credentials, '*', {
			method,
			url,
			headers: body === '' ? headers : { ...headers, 'content-type': 'application/json' },
			body,
			service: 'cloudfront-keyvaluestore',
			now: clock.wall()
		}).headers;
		return call(`cloudfront kvs ${method}`, url, {
			method,
			headers: signed,
			...(body === '' ? {} : { body })
		});
	};
	const describe = async (): Promise<KvsState> => {
		const res = await kv('GET', '');
		const body = (await res.json()) as { TotalSizeInBytes?: number };
		return { etag: res.headers.get('etag') ?? '', bytes: body.TotalSizeInBytes ?? 0 };
	};
	/** One `UpdateKeys` with `If-Match: etag`: 'stale' on a 409 (another writer moved the ETag). */
	const update = async (ops: readonly KvOp[], etag: string): Promise<'ok' | 'stale'> => {
		const body = JSON.stringify({
			Puts: ops.flatMap((op) => ('put' in op ? [{ Key: op.put, Value: op.value }] : [])),
			Deletes: ops.flatMap((op) => ('delete' in op ? [{ Key: op.delete }] : []))
		});
		try {
			await kv('POST', '/keys', body, { 'if-match': etag });
			return 'ok';
		} catch (error) {
			if (error instanceof TargetError && error.status === 409) return 'stale';
			throw error;
		}
	};
	const invalidate = async (paths: readonly string[]): Promise<void> => {
		const items = paths.map((p) => `<Path>${xml_escape(p)}</Path>`).join('');
		const body = `<?xml version="1.0" encoding="UTF-8"?><InvalidationBatch xmlns="http://cloudfront.amazonaws.com/doc/${API_VERSION}/"><CallerReference>og-${clock.wall()}-${random.uuid()}</CallerReference><Paths><Quantity>${paths.length}</Quantity><Items>${items}</Items></Paths></InvalidationBatch>`;
		await cf('POST', `/distribution/${o.distributionId}/invalidation`, body, {
			'content-type': 'text/xml'
		});
	};

	const target = defineEdge<'cache-control'>({
		name: 'cloudfront',
		caps: {
			nodes: 'kv',
			tags: { header: o.tagHeader, max: 50, maxTagBytes: 256, maxHeaderBytes: 8192 },
			purge: { perCall: 3000, perSecond: 150, inProgress: 3000, latencyMs: 60_000 },
			// derived by check() from ResponseCompletionTimeout; grants wait for it (§8.3)
			get maxFillMs() {
				return derived_fill_ms ?? 1;
			},
			freshness: 'cache-control',
			stale: { sie: true, swr: 'none' },
			esi: 'none',
			views: 'log',
			log: cloudfront_log(o.logFields ?? CLOUDFRONT_LOG_FIELDS),
			prefixPurge: true,
			kvBytes: o.kvBytes ?? KVS_STORE_BYTES
		},
		grant: (g) => ({ [o.tagHeader]: g.tags.join(',') }),
		async purge(sel) {
			// a tag is a `#tag` path item (§11.2; UNVERIFIED wire spelling, §24.5); a prefix a wildcard
			if ('tags' in sel) await invalidate(sel.tags.map((t) => `#${t}`));
			else await invalidate([`${sel.prefix.replace(/\/+$/, '')}*`]);
		},
		/** One batch under the lease the caller holds: `If-Match` with the store's ETag; a 409 (a
		 *  stale ETag) is read again and retried, so no put is lost to a concurrent writer. */
		async publish(ops) {
			for (let n = 1; ; n++) {
				const { etag } = await describe();
				if ((await update(ops, etag)) === 'ok') return;
				if (n >= ETAG_RETRIES)
					throw new TargetError('cloudfront kvs UpdateKeys', 409, 'the ETag kept moving');
			}
		},
		async *list(prefix) {
			let token: string | undefined;
			do {
				const q = new URLSearchParams({ MaxResults: '50' });
				if (token !== undefined) q.set('NextToken', token);
				const res = await kv('GET', `/keys?${q}`);
				const page = (await res.json()) as { Items?: { Key: string }[]; NextToken?: string };
				for (const item of page.Items ?? []) if (item.Key.startsWith(prefix)) yield item.Key;
				token = page.NextToken;
			} while (token);
		},
		async check(proof: EdgeProof): Promise<EdgeCheck> {
			return check_distribution(o, proof, cf, (ms) => (derived_fill_ms = ms));
		}
	});
	return Object.assign(target, { describe, update, lease: o.lease });
}

type Cf = (
	method: string,
	path: string,
	body?: string,
	headers?: Record<string, string>
) => Promise<Response>;

/** The distribution check (§8.3): refuses, naming the field, unless every condition holds; on
 *  success it derives `maxFillMs` from the origin's `ResponseCompletionTimeout`. Field names in
 *  the XML are UNVERIFIED where §24.5 says so (`OriginMtlsConfig`, `ResponseCompletionTimeout`). */
export async function check_distribution(
	o: CloudfrontTargetOptions,
	proof: EdgeProof,
	cf: Cf,
	derive: (ms: number) => void
): Promise<EdgeCheck> {
	const unsafe = (field: string, detail: string): EdgeCheck => ({
		ok: false,
		code: 'postrender_cloudfront_config_unsafe',
		detail: `${field}: ${detail}`
	});
	let config: string;
	try {
		config = await (await cf('GET', `/distribution/${o.distributionId}/config`)).text();
	} catch (error) {
		return {
			ok: false,
			code: 'postrender_cloudfront_config_unchecked',
			detail: error instanceof Error ? error.message : String(error)
		};
	}
	if ((xml_text(config, 'ContinuousDeploymentPolicyId') ?? '').trim() !== '')
		return unsafe(
			'ContinuousDeploymentPolicyId',
			'a continuous-deployment policy has no completion timeout'
		);
	const default_behavior = xml_text(config, 'DefaultCacheBehavior') ?? '';
	const behaviors = [
		{ pattern: '*', xml: default_behavior },
		...xml_blocks(xml_text(config, 'CacheBehaviors') ?? '', 'CacheBehavior').map((xml) => ({
			pattern: xml_text(xml, 'PathPattern') ?? '',
			xml
		}))
	];
	const chosen = behaviors.filter((b) => o.behaviors.includes(b.pattern));
	if (chosen.length === 0) return unsafe('behaviors', 'none of the named cache behaviours exists');
	const origins = xml_blocks(xml_text(config, 'Origins') ?? '', 'Origin');
	const origin_ids = new Set(chosen.map((b) => xml_text(b.xml, 'TargetOriginId')));
	let fill_ms = 0;
	const certs: { pin: string; notAfter: number }[] = [];
	for (const id of origin_ids) {
		const origin = origins.find((x) => xml_text(x, 'Id') === id);
		if (origin === undefined)
			return unsafe('TargetOriginId', `origin ${id} is not in the distribution`);
		const timeout = Number(xml_text(origin, 'ResponseCompletionTimeout'));
		if (!(timeout > 0)) return unsafe('ResponseCompletionTimeout', `origin ${id} sets none`);
		fill_ms = Math.max(fill_ms, timeout * 1000);
		const mtls = xml_text(origin, 'OriginMtlsConfig');
		const cert = mtls === undefined ? undefined : xml_text(mtls, 'ClientCertificateArn');
		if (cert === undefined) return unsafe('OriginMtlsConfig', `origin ${id} has no origin mTLS`);
		// oxlint-disable-next-line ogygia/no-silent-failures -- no pin read is refused just below (postrender_cloudfront_config_unsafe)
		const pin = await acm_pin(o.credentials, cert).catch(() => null);
		if (pin === null)
			return {
				ok: false,
				code: 'postrender_cloudfront_config_unchecked',
				detail: `acm:GetCertificate ${cert}`
			};
		if (!proof.pins.map((p) => p.toLowerCase()).includes(pin.pin))
			return unsafe('OriginMtlsConfig', `origin ${id}'s certificate is not in edgeOrigin.pins`);
		certs.push(pin);
		// every behaviour to the proved origin runs both functions (no client og-* header reaches it)
		for (const b of behaviors.filter((x) => xml_text(x.xml, 'TargetOriginId') === id)) {
			const events = xml_blocks(b.xml, 'EventType');
			if (!events.includes('viewer-request') || !events.includes('viewer-response'))
				return unsafe('FunctionAssociations', `behaviour ${b.pattern} lacks the viewer functions`);
		}
	}
	for (const b of chosen) {
		const policy_id = xml_text(b.xml, 'CachePolicyId');
		if (!policy_id) return unsafe('CachePolicyId', `behaviour ${b.pattern} has no cache policy`);
		const policy = await (await cf('GET', `/cache-policy/${policy_id}`)).text();
		if (Number(xml_text(policy, 'MinTTL') ?? '0') !== 0) return unsafe('MinTTL', 'must be 0');
		const headers = xml_blocks(xml_text(policy, 'HeadersConfig') ?? '', 'Name').map((h) =>
			h.toLowerCase()
		);
		if (!headers.includes('og-key'))
			return unsafe('HeadersConfig', 'the cache policy must include og-key');
		const cookies = xml_text(xml_text(policy, 'CookiesConfig') ?? '', 'CookieBehavior');
		if (cookies !== undefined && cookies !== 'none')
			return unsafe('CookiesConfig', 'the cache policy must key on no cookies');
		const log_arn = xml_text(b.xml, 'RealtimeLogConfigArn');
		if (!log_arn)
			return unsafe('RealtimeLogConfigArn', `behaviour ${b.pattern} has no real-time log`);
		const log = await (
			await cf(
				'POST',
				'/get-realtime-log-config/',
				`<?xml version="1.0" encoding="UTF-8"?><GetRealtimeLogConfigRequest xmlns="http://cloudfront.amazonaws.com/doc/${API_VERSION}/"><ARN>${xml_escape(log_arn)}</ARN></GetRealtimeLogConfigRequest>`,
				{ 'content-type': 'text/xml' }
			)
		).text();
		if (Number(xml_text(log, 'SamplingRate')) !== 100) return unsafe('SamplingRate', 'must be 100');
		const fields = xml_blocks(xml_text(log, 'Fields') ?? '', 'Field');
		if (fields.includes('cs-cookie') || fields.includes('cs-headers'))
			return unsafe('Fields', 'the real-time log must not carry cs-cookie or cs-headers');
		const want = o.logFields ?? CLOUDFRONT_LOG_FIELDS;
		if (want.some((f, i) => fields[i] !== f))
			return unsafe(
				'Fields',
				`the real-time log's fields must start ${want.join(', ')}, in that order (cloudfront({ logFields }) names another)`
			);
	}
	derive(fill_ms);
	return { ok: true, derived: { maxFillMs: fill_ms }, certs };
}

/** The pin and expiry of an ACM certificate (`acm:GetCertificate`, us-east-1); null when the
 *  answer holds no certificate that parses. */
async function acm_pin(
	creds: AwsCredentials,
	arn: string
): Promise<{ pin: string; notAfter: number } | null> {
	const url = new URL('https://acm.us-east-1.amazonaws.com/');
	const body = JSON.stringify({ CertificateArn: arn });
	const headers = sigv4(creds, 'us-east-1', {
		method: 'POST',
		url,
		headers: {
			'content-type': 'application/x-amz-json-1.1',
			'x-amz-target': 'CertificateManager.GetCertificate'
		},
		body,
		service: 'acm',
		now: clock.wall()
	});
	const res = await call('acm GetCertificate', url, { method: 'POST', headers, body });
	return pem_cert(((await res.json()) as { Certificate?: string }).Certificate ?? '');
}

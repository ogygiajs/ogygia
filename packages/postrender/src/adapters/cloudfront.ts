/**
 * postrender — CloudFront edge adapter: CreateInvalidation with real SigV4 request signing.
 *
 * CloudFront has NO tag purge — path invalidation with wildcards is native, so
 * `purgeWhere({ prefix })` becomes `<prefix>/*` (+ the bare prefix path). `headers()` adds
 * nothing: the distribution honors the origin's `cache-control` (stamped by the verdict).
 *
 * `baseUrl` override points the SAME adapter at the harness's edge emulator — e2e exercises
 * this exact signing/requesting code, not a mock of it.
 */
import { createHmac, createHash } from 'node:crypto';
import { clock, net, random } from '@ogygia/machine';
import type { EdgeAdapter, PostrenderMeta } from '../types.ts';
import { normalize_prefix, subtree_prefix } from '../key.ts';
import { OgygiaError } from '../messages.ts';
import { PurgeBatch } from './batch.ts';

// ── regexes
const XML_SPECIAL_G = /[&<>"']/g;
const XML_ENTITY: Readonly<Record<string, string>> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&apos;'
};
const xml_escape = (s: string): string => s.replace(XML_SPECIAL_G, (c) => XML_ENTITY[c]);
const DASH_COLON_G = /[-:]/g;
const MILLISECONDS_RE = /\.\d{3}/;
const TRAILING_SLASHES_RE = /\/+$/;

export interface CloudfrontConfig {
	distributionId: string;
	accessKeyId: string;
	secretAccessKey: string;
	/** Harness override: send API calls here instead of the real AWS endpoint. */
	baseUrl?: string;
}

const SERVICE = 'cloudfront';
const REGION = 'us-east-1';
const API_HOST = 'cloudfront.amazonaws.com';
const API_VERSION = '2020-05-31';

const hex_sha = (data: string) => createHash('sha256').update(data).digest('hex');
const hmac = (key: Buffer | string, data: string) =>
	createHmac('sha256', key).update(data).digest();

/** amz dates: `20260901T120000Z` / `20260901`. */
function amz_dates(): { datetime: string; date: string } {
	const iso = new Date(clock.wall())
		.toISOString()
		.replace(DASH_COLON_G, '')
		.replace(MILLISECONDS_RE, '');
	return { datetime: iso, date: iso.slice(0, 8) };
}

export class CloudFrontEdge implements EdgeAdapter {
	readonly name: string = 'cloudfront';
	#config: CloudfrontConfig;
	#api_base: string;
	#urls = new PurgeBatch((urls) => this.#create_invalidation(urls), 1000);

	constructor(config: CloudfrontConfig) {
		this.#config = config;
		this.#api_base = (config.baseUrl ?? `https://${API_HOST}`).replace(TRAILING_SLASHES_RE, '');
	}

	headers(_meta?: PostrenderMeta): Record<string, string> {
		return {}; // the distribution honors origin cache-control — nothing extra to stamp
	}

	purgeUrl(url: string): Promise<void> {
		return this.#urls.add(url);
	}

	async purgeWhere({ prefix }: { prefix: string }): Promise<void> {
		const p = normalize_prefix(prefix);
		const subtree = `${subtree_prefix(p)}*`;
		await this.#create_invalidation(p === '/' ? [subtree] : [p, subtree]);
	}

	async #create_invalidation(paths: string[]): Promise<void> {
		const config = this.#config;
		const items = paths.map((p) => `<Path>${xml_escape(p)}</Path>`).join('');
		// wall: a reference unique across processes
		const body = `<?xml version="1.0" encoding="UTF-8"?><InvalidationBatch xmlns="http://cloudfront.amazonaws.com/doc/${API_VERSION}/"><CallerReference>og-${clock.wall()}-${Math.floor(random.float() * 1e6)}</CallerReference><Paths><Quantity>${paths.length}</Quantity><Items>${items}</Items></Paths></InvalidationBatch>`;
		const path = `/${API_VERSION}/distribution/${config.distributionId}/invalidation`;
		const { datetime, date } = amz_dates();
		const payload_hash = hex_sha(body);
		// SigV4 canonical request → string-to-sign → derived key chain → signature.
		const canonical = [
			'POST',
			path,
			'',
			`host:${API_HOST}`,
			`x-amz-content-sha256:${payload_hash}`,
			`x-amz-date:${datetime}`,
			'',
			'host;x-amz-content-sha256;x-amz-date',
			payload_hash
		].join('\n');
		const scope = `${date}/${REGION}/${SERVICE}/aws4_request`;
		const string_to_sign = ['AWS4-HMAC-SHA256', datetime, scope, hex_sha(canonical)].join('\n');
		const k_date = hmac(`AWS4${config.secretAccessKey}`, date);
		const k_region = hmac(k_date, REGION);
		const k_service = hmac(k_region, SERVICE);
		const k_signing = hmac(k_service, 'aws4_request');
		const signature = createHmac('sha256', k_signing).update(string_to_sign).digest('hex');
		const res = await net.fetch(this.#api_base + path, {
			method: 'POST',
			headers: {
				host: API_HOST,
				'content-type': 'text/xml',
				'x-amz-content-sha256': payload_hash,
				'x-amz-date': datetime,
				authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=${signature}`
			},
			body
		});
		if (!res.ok) {
			throw new OgygiaError('postrender_adapter_request_failed', {
				what: 'cloudfront invalidation',
				status: res.status,
				// oxlint-disable-next-line ogygia/no-silent-failures -- the failure is thrown just here; its body is only detail
				body: await res.text().catch(() => '')
			});
		}
	}
}

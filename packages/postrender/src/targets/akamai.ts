/**
 * `akamai({ purge, tier, network?, site?, cpCode?, maxFillMs })` (§8.2, §11.2), the origin half
 * from `@ogygia/postrender/akamai`: one `Edge-Control` value per grant (`max-age`, plus `dca=esi`
 * when the leaf has edge holes), `Edge-Cache-Tag`, and Fast Purge by tag, signed with EdgeGrid.
 * Akamai has no read API in scope, so `check()` answers `checklist` (§10.3).
 */
import { createHash, createHmac } from 'node:crypto';
import { clock, random } from '@ogygia/machine';
import { AKAMAI_GRANT_FIELD } from '../defaults.ts';
import { defineEdge } from '../define-edge.ts';
import type { EdgeTarget } from '../types.ts';
import { akamai_log } from '../views.ts';
import { call } from './http.ts';

export interface EdgeGridCredentials {
	readonly host: string;
	readonly clientToken: string;
	readonly clientSecret: string;
	readonly accessToken: string;
}

export interface AkamaiTargetOptions {
	readonly purge: EdgeGridCredentials;
	readonly tier: 'basic' | 'dynamic' | 'enterprise';
	readonly site?: string;
	readonly network?: 'production' | 'staging';
	/** Also purged by CP code on `evict('all')` and `{ build }`: whether a tag purge reaches objects
	 *  keyed by a variable set from sub-request content is unverified (§8.2). */
	readonly cpCode?: number;
	/** A bound on the whole origin response, retries included (required: no API in scope reads it). */
	readonly maxFillMs: number;
}

/** Tags whose purge also sends the CP-code purge: the app (`'all'`) and a build. */
const CP_CODE_TAG_RE = /^og\.[ob]\./;

const b64_hmac = (key: string, data: string): string =>
	createHmac('sha256', key).update(data).digest('base64');

/** EdgeGrid's timestamp: `yyyyMMddTHH:mm:ss+0000`. */
export function edgegrid_timestamp(now: number): string {
	const iso = new Date(now).toISOString();
	return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 19)}+0000`;
}

/** The EdgeGrid `Authorization` header (EG1-HMAC-SHA256) for one POST. */
export function edgegrid_auth(
	c: EdgeGridCredentials,
	url: URL,
	body: string,
	timestamp: string,
	nonce: string
): string {
	const prefix = `EG1-HMAC-SHA256 client_token=${c.clientToken};access_token=${c.accessToken};timestamp=${timestamp};nonce=${nonce};`;
	const data = [
		'POST',
		url.protocol.replace(':', ''),
		c.host,
		url.pathname + url.search,
		'',
		createHash('sha256').update(body).digest('base64'),
		prefix
	].join('\t');
	return `${prefix}signature=${b64_hmac(b64_hmac(c.clientSecret, timestamp), data)}`;
}

export function akamai(o: AkamaiTargetOptions): EdgeTarget<'targeted'> {
	const network = o.network ?? 'production';
	const post = async (path: string, objects: readonly (string | number)[]): Promise<void> => {
		const url = new URL(`https://${o.purge.host}${path}`);
		const body = JSON.stringify({ objects });
		await call(`akamai ${path}`, url, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				authorization: edgegrid_auth(
					o.purge,
					url,
					body,
					edgegrid_timestamp(clock.wall()),
					random.uuid()
				)
			},
			body
		});
	};
	return defineEdge<'targeted'>({
		name: 'akamai',
		caps: {
			nodes: 'subrequest',
			tags: { header: 'edge-cache-tag', max: 128, maxTagBytes: 128, maxHeaderBytes: 128 * 129 },
			purge: { perCall: 500, perSecond: 500 / 60, latencyMs: 5_000 },
			maxFillMs: o.maxFillMs,
			freshness: 'targeted',
			stale: { sie: false, swr: 'none' },
			esi: 'native',
			views: 'log',
			log: akamai_log,
			prefixPurge: false
		},
		grant(g) {
			return {
				[AKAMAI_GRANT_FIELD]: g.esi ? `max-age=${g.life.ttl}, dca=esi` : `max-age=${g.life.ttl}`,
				'edge-cache-tag': g.tags.join(',')
			};
		},
		async purge(sel) {
			if (!('tags' in sel)) throw new TypeError('akamai: no prefix purge (caps.prefixPurge)');
			await post(`/ccu/v3/invalidate/tag/${network}`, sel.tags);
			if (o.cpCode !== undefined && sel.tags.some((t) => CP_CODE_TAG_RE.test(t)))
				await post(`/ccu/v3/invalidate/cpcode/${network}`, [o.cpCode]);
		},
		check: async () => ({ ok: true, detail: 'checklist' })
	});
}

/**
 * `cloudflare({ zoneId, apiToken, plan?, site, origin })` (§8.1, §11.2), the origin half from
 * `@ogygia/postrender/cloudflare`: the grant headers the Worker reads (`og-tags`, `og-edge-cache`),
 * tag purge through the zone API, and the zone check (§10.3). The token stays at origin.
 *
 * @packageDocumentation
 */
import { CLOUDFLARE_MAX_FILL_MS } from '../defaults.ts';
import { defineEdge } from '../define-edge.ts';
import { serializeEdgeCache } from '../edge/wire.ts';
import type { EdgeCheck, EdgeProof, EdgeTarget } from '../types.ts';
import { pem_cert, pem_sha256 } from './pem.ts';
import { call } from './http.ts';
import { cloudflare_log } from '../views.ts';

/** Purge calls per second, by plan (§22): Free 5 a minute, Pro 5/s, Business 10/s, Enterprise
 *  50/s. `caps.purge.perSecond` counts tags, so the target states this rate times `perCall`. */
export const CLOUDFLARE_PURGE_RATE: Readonly<Record<CloudflarePlan, number>> = {
	free: 5 / 60,
	pro: 5,
	business: 10,
	enterprise: 50
};
/** Tags per purge call (§22). */
export const CLOUDFLARE_TAGS_PER_CALL = 100;
export type CloudflarePlan = 'free' | 'pro' | 'business' | 'enterprise';

const API = 'https://api.cloudflare.com/client/v4';

export interface CloudflareTargetOptions {
	readonly zoneId: string;
	readonly apiToken: string;
	readonly plan?: CloudflarePlan;
	/** The public site, e.g. `https://www.example.com`: the Worker's routes must cover it. */
	readonly site: string;
	/** The proxied origin hostname the Worker fetches, with zone-level AOP. */
	readonly origin: string;
}

type Envelope<T> = { success?: boolean; result?: T };

export function cloudflare(o: CloudflareTargetOptions): EdgeTarget<'function'> {
	const auth = { authorization: `Bearer ${o.apiToken}`, 'content-type': 'application/json' };
	const get = async <T>(path: string): Promise<T | undefined> => {
		const res = await call(`cloudflare GET ${path}`, `${API}${path}`, { headers: auth });
		return ((await res.json()) as Envelope<T>).result;
	};
	return defineEdge<'function'>({
		name: 'cloudflare',
		caps: {
			nodes: 'put',
			tags: { header: 'og-tags', max: 1000, maxTagBytes: 1024, maxHeaderBytes: 128 * 1024 },
			purge: {
				perCall: CLOUDFLARE_TAGS_PER_CALL,
				perSecond: CLOUDFLARE_PURGE_RATE[o.plan ?? 'free'] * CLOUDFLARE_TAGS_PER_CALL,
				// @why Cloudflare states no bound on a purge's time to effect; 5 s is typical, unverified (§24.5) (test: test/comments-a-targets.test.ts › the Cloudflare target counts a purge as landed 5 s after it is sent)
				latencyMs: 5_000
			},
			maxFillMs: CLOUDFLARE_MAX_FILL_MS,
			freshness: 'function',
			stale: { sie: true, swr: 'marked' },
			esi: 'function',
			views: 'log',
			log: cloudflare_log,
			prefixPurge: false
		},
		grant(g) {
			return {
				'og-tags': g.tags.join(','),
				'og-edge-cache': serializeEdgeCache({ ...g.life, until: g.until, read: g.read })
			};
		},
		async purge(sel) {
			if (!('tags' in sel)) throw new TypeError('cloudflare: no prefix purge (caps.prefixPurge)');
			await call('cloudflare purge', `${API}/zones/${o.zoneId}/purge_cache`, {
				method: 'POST',
				headers: auth,
				body: JSON.stringify({ tags: sel.tags })
			});
		},
		async check(proof: EdgeProof): Promise<EdgeCheck> {
			const unsafe = (field: string, detail: string): EdgeCheck => ({
				ok: false,
				code: 'postrender_cloudflare_config_unsafe',
				detail: `${field}: ${detail}`
			});
			// @why the zone API's field names and shapes are unverified against the live API (§24.5) (test: test/emulate.test.ts › a Cloudflare zone passes its check and purges by tag, from this process)
			const settings = await get<{ enabled?: boolean }>(
				`/zones/${o.zoneId}/origin_tls_client_auth/settings`
			);
			if (settings?.enabled !== true)
				return unsafe('origin_tls_client_auth', 'zone-level AOP is off');
			const certs =
				(await get<readonly { certificate?: string; status?: string }[]>(
					`/zones/${o.zoneId}/origin_tls_client_auth`
				)) ?? [];
			const pins = new Set(proof.pins.map((p) => p.toLowerCase()));
			const active = certs.filter((c) => c.certificate && (c.status ?? 'active') === 'active');
			if (!active.some((c) => pins.has(pem_sha256(c.certificate!))))
				return unsafe('origin_tls_client_auth', 'no zone AOP certificate is in edgeOrigin.pins');
			const host = new URL(o.site).host;
			const routes =
				(await get<readonly { pattern?: string; script?: string }[]>(
					`/zones/${o.zoneId}/workers/routes`
				)) ?? [];
			if (!routes.some((r) => r.script && r.pattern === `${host}/*`))
				return unsafe('workers/routes', `no Worker route covers ${host}/*`);
			const rules =
				(
					await get<{ rules?: readonly { expression?: string; action?: string }[] }>(
						`/zones/${o.zoneId}/rulesets/phases/http_request_firewall_custom/entrypoint`
					)
				)?.rules ?? [];
			const guard = rules.some(
				(r) =>
					r.action === 'block' &&
					r.expression?.includes('cf.worker.upstream_zone') &&
					r.expression.includes(o.origin)
			);
			if (!guard)
				return unsafe(
					'rulesets',
					`no WAF rule blocks requests to ${o.origin} that do not come from the zone's Worker`
				);
			return {
				ok: true,
				certs: active.flatMap((c) => {
					const cert = pem_cert(c.certificate!);
					return cert === null ? [] : [cert];
				})
			};
		}
	});
}

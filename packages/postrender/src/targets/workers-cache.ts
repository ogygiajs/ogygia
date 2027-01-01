/**
 * The Workers Cache slot (§8.1a): designed, not shipped. Two workers, a front one that walks and
 * keys and an inner one behind Workers Cache keyed by `ctx.props`; purge through a mutually
 * authenticated route the front worker serves on a separate hostname. Its vendor facts are
 * unverified (§24.5), so its `check()` refuses and no grant goes to it. Not exported: it fits
 * `EdgeTarget` unchanged, and ships once the release checklist passes.
 *
 * @packageDocumentation
 */
import { CLOUDFLARE_MAX_FILL_MS } from '../defaults.ts';
import { defineEdge } from '../define-edge.ts';
import type { EdgeTarget } from '../types.ts';
import { call } from './http.ts';
import { cloudflare_log } from '../views.ts';

export interface WorkersCacheOptions {
	/** The purge hostname with mTLS on, e.g. `https://purge.example.com`. */
	readonly purgeOrigin: string;
	/** `<base><islands_endpoint()>` of the app. */
	readonly endpoint: string;
}

export function workers_cache(o: WorkersCacheOptions): EdgeTarget<'cache-control'> {
	return defineEdge<'cache-control'>({
		name: 'cloudflare-workers-cache',
		caps: {
			nodes: 'put',
			tags: { header: 'cache-tag', max: 1000, maxTagBytes: 1024, maxHeaderBytes: 128 * 1024 },
			purge: { perCall: 100, perSecond: 5, latencyMs: 5_000 },
			maxFillMs: CLOUDFLARE_MAX_FILL_MS,
			freshness: 'cache-control',
			stale: { sie: true, swr: 'none' },
			esi: 'none',
			views: 'log',
			log: cloudflare_log,
			prefixPurge: false
		},
		grant: (g) => ({ 'cache-tag': g.tags.join(',') }),
		async purge(sel) {
			if (!('tags' in sel)) throw new TypeError('workers cache: no prefix purge');
			// @why the platform's TLS stack presents origin's client certificate on this connection (test: test/comments-a-targets.test.ts › a Workers Cache purge goes to the purge hostname with no credential of its own)
			await call('workers cache purge', `${o.purgeOrigin}${o.endpoint}/postrender/purge`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ tags: sel.tags })
			});
		},
		check: async () => ({
			ok: false,
			code: 'postrender_target_unverified',
			detail: 'Workers Cache is designed, not verified on the platform (§8.1a, §24.5)'
		})
	});
}

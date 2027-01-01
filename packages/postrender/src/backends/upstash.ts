/**
 * `upstash(cfg)` (§11.1), from `@ogygia/postrender/upstash`: the Valkey backend's scripts over
 * Upstash's REST API, one HTTPS call per command, with no client library.
 *
 * One region: strong and atomic, as Valkey. A global database replicates reads to other regions;
 * whether a script is atomic across them is unverified (§24.5), so a global database declares no
 * atomic compare (`Once` becomes `WritesBounded`, §29.4) and the app gives its replication bound
 * as `global.lagMs`, which no documented figure supplies.
 *
 * @packageDocumentation
 */
import { net } from '@ogygia/machine';
import type { Backend, PageEntry } from '../types.ts';
import { redis_backend, type RunScript } from './redis.ts';

const TRAILING_SLASHES_RE = /\/+$/;

export interface UpstashConfig {
	/** The REST endpoint, e.g. `https://usw1-xxxx.upstash.io`. */
	readonly url: string;
	readonly token: string;
	readonly prefix?: string;
	/** A global database: its read replicas lag the primary by up to `lagMs`. */
	readonly global?: { readonly lagMs: number };
	/** The plan's largest request (bytes). Default 1 MB, Upstash's free plan (unverified per plan). */
	readonly maxValueBytes?: number;
	readonly fetch?: typeof fetch;
}

/** An Upstash error reply, as the REST API sends it: `{ error }` with a 4xx or 5xx. */
export class UpstashError extends Error {
	readonly status: number;
	constructor(message: string, status: number) {
		super(message);
		this.name = 'UpstashError';
		this.status = status;
	}
}

export function upstash_runner(cfg: UpstashConfig): RunScript {
	const base = cfg.url.replace(TRAILING_SLASHES_RE, '');
	const send = cfg.fetch ?? net.fetch;
	return async (script, keys, args) => {
		const res = await send(base, {
			method: 'POST',
			headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
			body: JSON.stringify(['EVAL', script, String(keys.length), ...keys, ...args])
		});
		// oxlint-disable-next-line ogygia/no-silent-failures -- a body that is not JSON is reported just below with its status
		const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
		if (body.error !== undefined || !res.ok)
			throw new UpstashError(body.error ?? `upstash answered ${res.status}`, res.status);
		return body.result ?? null;
	};
}

export function upstash<E = PageEntry>(cfg: UpstashConfig): Backend<E> {
	const global = cfg.global;
	return redis_backend<E>({
		name: 'upstash',
		run: upstash_runner(cfg),
		...(cfg.prefix === undefined ? {} : { prefix: cfg.prefix }),
		caps: {
			ttl: 'native',
			atomicCompare: global === undefined,
			consistency: global === undefined ? 'strong' : 'eventual',
			lagMs: global?.lagMs ?? 0,
			maxValueBytes: cfg.maxValueBytes ?? 1_000_000,
			shared: true
		}
	});
}

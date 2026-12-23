import { net } from '@ogygia/machine';
import type { PostrenderEntry, PostrenderPutOptions, PostrenderStore } from '../types.ts';
import { normalize_prefix, subtree_prefix } from '../key.ts';
import { OgygiaError } from '../messages.ts';
import { KEY_NS, evict_tag, put_indexed, script_fence, type RunScript } from './tag-index.ts';
import { new_ticket, register_fence } from '../fence.ts';

const GLOB_ACTIVE_G = /[*?[\]\\]/g;
const TRAILING_SLASHES_RE = /\/+$/;

const SCAN_COUNT = 250;

export interface UpstashConfig {
	/** The REST endpoint, e.g. `https://usw1-xxxx.upstash.io`. */
	url: string;
	token: string;
}

function glob_escape(value: string): string {
	return value.replace(GLOB_ACTIVE_G, (c) => `\\${c}`);
}

/**
 * A store on Upstash Redis over its REST API: no client library and no connection, every command
 * is one HTTPS call, which suits serverless and edge origins. The same keys and the same Lua scripts
 * as `ValkeyStore`.
 *
 *   postrender.handle({ store: new UpstashStore({ url: env.UPSTASH_REDIS_REST_URL,
 *                                                 token: env.UPSTASH_REDIS_REST_TOKEN }) })
 */
export class UpstashStore implements PostrenderStore {
	#base: string;
	#token: string;

	constructor(config: UpstashConfig) {
		this.#base = config.url.replace(TRAILING_SLASHES_RE, '');
		this.#token = config.token;
		register_fence(this, script_fence(this.#eval, 'upstash'));
	}

	async get(key: string): Promise<PostrenderEntry | null> {
		const raw = await this.#command<string | null>(['GET', KEY_NS + key]);
		if (!raw) return null;
		try {
			return JSON.parse(raw);
			// oxlint-disable-next-line ogygia/no-silent-failures -- an entry that does not parse is a miss: the page renders again
		} catch {
			return null;
		}
	}

	async put(key: string, entry: PostrenderEntry, options: PostrenderPutOptions): Promise<void> {
		await put_indexed(this.#eval, 'upstash', key, entry, options, new_ticket(options.ttl));
	}

	async evict(key: string): Promise<void> {
		await this.#command(['DEL', KEY_NS + key]);
	}

	async evictWhere({ prefix }: { prefix: string }): Promise<void> {
		const p = normalize_prefix(prefix);
		const pattern = `${glob_escape(KEY_NS + subtree_prefix(p))}*`;
		let cursor = '0';
		do {
			const reply = await this.#command<[string, string[]]>([
				'SCAN',
				cursor,
				'MATCH',
				pattern,
				'COUNT',
				SCAN_COUNT
			]);
			cursor = String(reply[0]);
			if (reply[1]?.length) await this.#command(['DEL', ...reply[1]]);
		} while (cursor !== '0');
		await this.#command(['DEL', KEY_NS + p]);
	}

	async evictByTag(tag: string): Promise<string[]> {
		return evict_tag(this.#eval, 'upstash', tag);
	}

	#eval: RunScript = (script, keys, args) =>
		this.#command(['EVAL', script, keys.length, ...keys, ...args]);

	/** One command, Upstash REST shape: POST the command as a JSON array → `{ result }`. */
	async #command<T>(parts: (string | number)[]): Promise<T> {
		const res = await net.fetch(this.#base, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${this.#token}`,
				'content-type': 'application/json'
			},
			body: JSON.stringify(parts.map(String))
		});
		if (!res.ok) {
			throw new OgygiaError('postrender_adapter_request_failed', {
				what: 'upstash command',
				status: res.status,
				// oxlint-disable-next-line ogygia/no-silent-failures -- the failure is thrown just here; its body is only detail
				body: await res.text().catch(() => '')
			});
		}
		return ((await res.json()) as { result: T }).result;
	}
}

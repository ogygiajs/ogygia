import type { PostrenderEntry, PostrenderPutOptions, PostrenderStore } from '../types.ts';
import { normalize_prefix, subtree_prefix } from '../key.ts';
import { OgygiaError } from '../messages.ts';
import { KEY_NS, evict_tag, fence_put, put_indexed, type RunScript } from './tag-index.ts';
import { RETRACT, type Retracts } from '../ticket.ts';

const GLOB_ACTIVE_G = /[*?[\]\\]/g;

const SCAN_COUNT = 250;

/** The minimal client surface: ioredis (lowercase set commands, arguments in order) and node-redis
 *  v4 (camelCase set commands, one options object per command) both satisfy it. The store tells
 *  them apart once, by `sAdd`, and calls each the way it reads its arguments. */
export interface ValkeyLike {
	get(key: string): Promise<string | null>;
	/** ioredis: `set(key, value, 'EX', ttl)`; node-redis v4 and v5: `set(key, value, { EX: ttl })`. */
	set(key: string, value: string, ...args: unknown[]): Promise<unknown>;
	/** ioredis: `del(...keys)`; node-redis v4 and v5: `del(keys[])`. */
	del(...keys: string[]): Promise<unknown>;
	/** ioredis: `scan(cursor, 'MATCH', p, 'COUNT', n)`; node-redis v4 and v5: `scan(cursor, { MATCH, COUNT })`, the cursor a string. */
	scan(cursor: string | number, ...args: unknown[]): Promise<unknown>;
	sadd?(key: string, ...members: string[]): Promise<unknown>;
	sAdd?(key: string, members: string | string[]): Promise<unknown>;
	smembers?(key: string): Promise<string[]>;
	sMembers?(key: string): Promise<string[]>;
	/** Unused since puts and tag evictions are Lua scripts; kept so a client typed as this compiles. */
	expire?(key: string, seconds: number): Promise<unknown>;
	/** Unused, as `expire`. */
	ttl?(key: string): Promise<number>;
	/** Unused, as `expire`. */
	TTL?(key: string): Promise<number>;
	/** ioredis: `eval(script, numKeys, ...keys, ...args)`; node-redis v4 and v5: `eval(script, { keys, arguments })`. */
	eval?(script: string, ...args: unknown[]): Promise<unknown>;
}

function read_scan_reply(reply: unknown): { cursor: string; keys: string[] } {
	if (Array.isArray(reply)) {
		return { cursor: String(reply[0]), keys: (reply[1] as string[]) ?? [] };
	}
	const obj = reply as { cursor: string | number; keys: string[] };
	return { cursor: String(obj.cursor), keys: obj.keys ?? [] };
}

function glob_escape(value: string): string {
	return value.replace(GLOB_ACTIVE_G, (c) => `\\${c}`);
}

interface Dialect {
	del: (keys: string[]) => Promise<unknown>;
	scan: (cursor: string, pattern: string) => Promise<unknown>;
	eval: RunScript;
}

const missing_eval = () =>
	Promise.reject(
		new OgygiaError('postrender_store_client_missing', { client: 'valkey', commands: 'eval' })
	);

function ordered(client: ValkeyLike): Dialect {
	return {
		del: (keys) => client.del(...keys),
		scan: (cursor, pattern) => client.scan(cursor, 'MATCH', pattern, 'COUNT', SCAN_COUNT),
		eval: (script, keys, args) =>
			client.eval ? client.eval(script, keys.length, ...keys, ...args) : missing_eval()
	};
}

type NodeRedis = ValkeyLike & {
	sAdd(key: string, members: string | string[]): Promise<unknown>;
	sMembers(key: string): Promise<string[]>;
};

function node_redis(client: NodeRedis): Dialect {
	const c = client as unknown as {
		del(keys: string[]): Promise<unknown>;
		scan(cursor: string, options: { MATCH: string; COUNT: number }): Promise<unknown>;
		eval?(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown>;
	};
	return {
		del: (keys) => c.del(keys),
		scan: (cursor, pattern) => c.scan(cursor, { MATCH: pattern, COUNT: SCAN_COUNT }),
		eval: (script, keys, args) =>
			c.eval ? c.eval(script, { keys, arguments: args }) : missing_eval()
	};
}

const is_node_redis = (client: ValkeyLike): client is NodeRedis =>
	typeof client.sAdd === 'function' && typeof client.sMembers === 'function';

/**
 * A store on Valkey or Redis, with the app's own client (ioredis or node-redis v4, both fit
 * {@link ValkeyLike}; ogygia takes no Redis dependency). Keys are `og:a:<path>`, expiring at the
 * app's wall-clock time plus the TTL (`PEXPIREAT`); prefix eviction is a cursor SCAN of ogygia's
 * keys alone, so no index can drift.
 * Each `og.source` tag is a SET of paths whose expiry a put only ever extends, to the longest
 * lifetime among its members. A put and a tag eviction are each one Lua script (`EVAL`), so
 * replicas sharing the server never leave a page that no tag reaches. A take-back of a render's
 * put leaves a fence `og:f:<id>` until the page would have expired, so the put never lands after.
 */
export class ValkeyStore implements PostrenderStore {
	#client: ValkeyLike;
	#speak: Dialect;

	constructor(client: ValkeyLike) {
		this.#client = client;
		this.#speak = is_node_redis(client) ? node_redis(client) : ordered(client);
	}

	async get(key: string): Promise<PostrenderEntry | null> {
		const raw = await this.#client.get(KEY_NS + key);
		if (!raw) return null;
		try {
			return JSON.parse(raw);
			// oxlint-disable-next-line ogygia/no-silent-failures -- an entry that does not parse is a miss: the page renders again
		} catch {
			return null;
		}
	}

	async put(key: string, entry: PostrenderEntry, options: PostrenderPutOptions): Promise<void> {
		await put_indexed(this.#speak.eval, 'valkey', key, entry, options);
	}

	// @why a take-back sets the put's fence first, then takes the page out through this store's own evict, so a subclass that keys its pages its own way is taken back too (test: test/postrender.test.ts › a subclass of the Valkey store that keeps its pages under its own keys has a failed put’s page taken back out under those keys (#3089))
	static {
		const retract: Retracts[typeof RETRACT] = async function (this: ValkeyStore, key, ticket) {
			await fence_put(this.#speak.eval, 'valkey', ticket);
			await this.evict(key);
		};
		Object.defineProperty(this.prototype, RETRACT, { value: retract });
	}

	async evict(key: string): Promise<void> {
		await this.#speak.del([KEY_NS + key]);
	}

	async evictWhere({ prefix }: { prefix: string }): Promise<void> {
		const p = normalize_prefix(prefix);
		await this.#scan_prefix(subtree_prefix(p), async (keys) => {
			await this.#speak.del(keys);
		});
		await this.#speak.del([KEY_NS + p]);
	}

	async evictByTag(tag: string): Promise<string[]> {
		return evict_tag(this.#speak.eval, 'valkey', tag);
	}

	async #scan_prefix(prefix: string, on_keys: (keys: string[]) => Promise<void>): Promise<void> {
		const pattern = `${glob_escape(KEY_NS + prefix)}*`;
		let cursor = '0';
		do {
			const reply = await this.#speak.scan(cursor, pattern);
			const page = read_scan_reply(reply);
			cursor = page.cursor;
			if (page.keys.length) await on_keys(page.keys);
		} while (cursor !== '0');
	}
}

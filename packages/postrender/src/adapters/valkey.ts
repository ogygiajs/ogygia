import type { PostrenderEntry, PostrenderPutOptions, PostrenderStore } from '../types.ts';
import { normalize_prefix, subtree_prefix } from '../key.ts';
import { OgygiaError } from '../messages.ts';

const GLOB_ACTIVE_G = /[*?[\]\\]/g;

const KEY_NS = 'og:a:';
const TAG_NS = 'og:t:';
const SCAN_COUNT = 250;

/** The minimal client surface: ioredis (lowercase set commands, arguments in order) and node-redis
 *  v4 (camelCase set commands, one options object per command) both satisfy it. The store tells
 *  them apart once, by `sAdd`, and calls each the way it reads its arguments. */
export interface ValkeyLike {
	get(key: string): Promise<string | null>;
	/** ioredis: `set(key, value, 'EX', ttl)`; node-redis v4: `set(key, value, { EX: ttl })`. */
	set(key: string, value: string, ...args: unknown[]): Promise<unknown>;
	/** ioredis: `del(...keys)`; node-redis v4: `del(keys[])`. */
	del(...keys: string[]): Promise<unknown>;
	/** ioredis: `scan(cursor, 'MATCH', p, 'COUNT', n)`; node-redis v4: `scan(cursor, { MATCH, COUNT })`. */
	scan(cursor: string | number, ...args: unknown[]): Promise<unknown>;
	sadd?(key: string, ...members: string[]): Promise<unknown>;
	sAdd?(key: string, members: string | string[]): Promise<unknown>;
	smembers?(key: string): Promise<string[]>;
	sMembers?(key: string): Promise<string[]>;
	expire?(key: string, seconds: number): Promise<unknown>;
	ttl?(key: string): Promise<number>;
	TTL?(key: string): Promise<number>;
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

/** How one client family spells the commands whose arguments the families read differently. */
interface Dialect {
	set(key: string, value: string, ttl: number): Promise<unknown>;
	del(keys: string[]): Promise<unknown>;
	scan(cursor: string, pattern: string): Promise<unknown>;
	sadd(key: string, member: string): Promise<unknown>;
	smembers(key: string): Promise<string[]>;
}

/** ioredis (and any client that reads its arguments in order, as the server does). */
function ordered(client: ValkeyLike): Dialect {
	const missing = (commands: string) =>
		new OgygiaError('postrender_store_client_missing', { client: 'valkey', commands });
	return {
		set: (key, value, ttl) => client.set(key, value, 'EX', ttl),
		del: (keys) => client.del(...keys),
		scan: (cursor, pattern) => client.scan(cursor, 'MATCH', pattern, 'COUNT', SCAN_COUNT),
		sadd: (key, member) =>
			client.sadd ? client.sadd(key, member) : Promise.reject(missing('sadd')),
		smembers: (key) =>
			client.smembers ? client.smembers(key) : Promise.reject(missing('smembers'))
	};
}

type NodeRedis = ValkeyLike & {
	sAdd(key: string, members: string | string[]): Promise<unknown>;
	sMembers(key: string): Promise<string[]>;
};

/** node-redis v4: each command takes one options object and drops any other extra argument. */
function node_redis(client: NodeRedis): Dialect {
	const c = client as unknown as {
		set(key: string, value: string, options: { EX: number }): Promise<unknown>;
		del(keys: string[]): Promise<unknown>;
		scan(cursor: number, options: { MATCH: string; COUNT: number }): Promise<unknown>;
	};
	return {
		set: (key, value, ttl) => c.set(key, value, { EX: ttl }),
		del: (keys) => c.del(keys),
		scan: (cursor, pattern) => c.scan(Number(cursor), { MATCH: pattern, COUNT: SCAN_COUNT }),
		sadd: (key, member) => client.sAdd(key, member),
		smembers: (key) => client.sMembers(key)
	};
}

const is_node_redis = (client: ValkeyLike): client is NodeRedis =>
	typeof client.sAdd === 'function' && typeof client.sMembers === 'function';

/**
 * A store on Valkey or Redis, with the app's own client (ioredis or node-redis v4, both fit
 * {@link ValkeyLike}; ogygia takes no Redis dependency). Keys are `og:a:<path>` with `EX` as the
 * TTL backstop; prefix eviction is a cursor SCAN of ogygia's keys alone, so no index can drift.
 * Each `og.source` tag is a SET of paths whose expiry a put only ever extends, to the longest
 * lifetime among its members.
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

	async put(
		key: string,
		entry: PostrenderEntry,
		{ ttl, tags }: PostrenderPutOptions
	): Promise<void> {
		await this.#speak.set(KEY_NS + key, JSON.stringify(entry), ttl);
		for (const tag of tags ?? []) {
			await this.#speak.sadd(TAG_NS + tag, key);
			// @why `EXPIRE … GT` treats a set with no expiry as never expiring, so it would never set the first one; TTL then EXPIRE does (test: test/postrender.test.ts › a longer-lived entry extends the tag set)
			const left = await this.#read_ttl(TAG_NS + tag);
			if (left === null || left < ttl) await this.#client.expire?.(TAG_NS + tag, ttl);
		}
	}

	async evict(key: string): Promise<void> {
		await this.#speak.del([KEY_NS + key]);
	}

	async evictWhere({ prefix }: { prefix: string }): Promise<void> {
		const p = normalize_prefix(prefix);
		await this.#scan_prefix(subtree_prefix(p), async (keys) => void (await this.#speak.del(keys)));
		await this.#speak.del([KEY_NS + p]);
	}

	async evictByTag(tag: string): Promise<string[]> {
		const members = await this.#speak.smembers(TAG_NS + tag);
		if (members.length) await this.#speak.del(members.map((m) => KEY_NS + m));
		await this.#speak.del([TAG_NS + tag]);
		return members;
	}

	/** Seconds left on a key (-1 = no expiry), or null when the client has no TTL command. */
	async #read_ttl(key: string): Promise<number | null> {
		const client = this.#client;
		if (client.ttl) return Number(await client.ttl(key));
		if (client.TTL) return Number(await client.TTL(key));
		return null;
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

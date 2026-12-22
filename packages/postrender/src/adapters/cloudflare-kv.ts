import type { PostrenderEntry, PostrenderPutOptions, PostrenderStore } from '../types.ts';
import { normalize_prefix, subtree_prefix } from '../key.ts';

const KEY_NS = 'og:a:';
const TAG_NS = 'og:t:';
const FILED_NS = 'og:g:';
const KV_MIN_TTL = 60;

/** The minimal Workers KV binding surface (KVNamespace, structurally). */
export interface KvNamespaceLike {
	get(key: string, type: 'text'): Promise<string | null>;
	put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
	delete(key: string): Promise<void>;
	list(options: {
		prefix: string;
		cursor?: string;
	}): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

/**
 * A store on Cloudflare Workers KV, with the Worker's own binding. KV has no sets and no scans but
 * lists by key prefix: pages are `og:a:<pathname>` (subtree eviction is one list) and each tag is
 * a set of sentinel keys `og:t:<tag>:<pathname>` (tag eviction is one list). A page keeps the tags
 * its stored render read in `og:g:<pathname>`, so a put takes back the sentinels of tags it no
 * longer reads.
 *
 * Differences from the other stores: KV is eventually consistent (an invalidation can serve the
 * old copy for about a minute at far locations), and a TTL under 60 seconds is raised to 60, KV's
 * floor.
 *
 *   import { env } from 'cloudflare:workers';
 *   postrender.handle({ store: new CloudflareKvStore(env.PAGES) })
 */
export class CloudflareKvStore implements PostrenderStore {
	#kv: KvNamespaceLike;

	constructor(kv: KvNamespaceLike) {
		this.#kv = kv;
	}

	async get(key: string): Promise<PostrenderEntry | null> {
		const raw = await this.#kv.get(KEY_NS + key, 'text');
		if (!raw) return null;
		try {
			return JSON.parse(raw);
			// oxlint-disable-next-line ogygia/no-silent-failures -- an entry that does not parse is a miss: the page renders again
		} catch {
			return null;
		}
	}

	/**
	 * KV has no transactions, so the writes go in an order whose every failure leaves an extra
	 * sentinel (a publish clears one page too many), never a stored page that a tag it read cannot
	 * reach: the page, its sentinels and its tag list first; the sentinels of tags it no longer reads
	 * last, once the page that stopped reading them is the stored one. Two puts of one page with
	 * different tags racing from two isolates can still lose a sentinel, as KV keeps the last write.
	 */
	async put(
		key: string,
		entry: PostrenderEntry,
		{ ttl, tags = [] }: PostrenderPutOptions
	): Promise<void> {
		const kv = this.#kv;
		const expirationTtl = Math.max(KV_MIN_TTL, ttl);
		const was = await this.#filed(key);
		await kv.put(KEY_NS + key, JSON.stringify(entry), { expirationTtl });
		for (const tag of tags) {
			await kv.put(`${TAG_NS}${tag}:${key}`, '1', { expirationTtl });
		}
		if (tags.length) await kv.put(FILED_NS + key, JSON.stringify(tags), { expirationTtl });
		else if (was.length) await kv.delete(FILED_NS + key);
		for (const tag of was) {
			if (!tags.includes(tag)) await kv.delete(`${TAG_NS}${tag}:${key}`);
		}
	}

	async #filed(key: string): Promise<string[]> {
		const raw = await this.#kv.get(FILED_NS + key, 'text');
		if (!raw) return [];
		try {
			return JSON.parse(raw);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a list that does not parse names no tag: its sentinels stay until they expire, a publish clears one page too many
		} catch {
			return [];
		}
	}

	async evict(key: string): Promise<void> {
		await this.#kv.delete(KEY_NS + key);
	}

	async evictWhere({ prefix }: { prefix: string }): Promise<void> {
		const kv = this.#kv;
		const p = normalize_prefix(prefix);
		for (const name of await this.#list_prefix(KEY_NS + subtree_prefix(p))) await kv.delete(name);
		await kv.delete(KEY_NS + p);
	}

	async evictByTag(tag: string): Promise<string[]> {
		const kv = this.#kv;
		const sentinel_prefix = `${TAG_NS}${tag}:`;
		const sentinels = await this.#list_prefix(sentinel_prefix);
		const keys: string[] = [];
		for (const name of sentinels) {
			const key = name.slice(sentinel_prefix.length);
			keys.push(key);
			await kv.delete(KEY_NS + key);
			await kv.delete(name);
		}
		return keys;
	}

	async #list_prefix(prefix: string): Promise<string[]> {
		const names: string[] = [];
		let cursor: string | undefined;
		do {
			const page = await this.#kv.list({ prefix, cursor });
			for (const k of page.keys) names.push(k.name);
			cursor = page.list_complete ? undefined : page.cursor;
		} while (cursor);
		return names;
	}
}

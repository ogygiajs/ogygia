import type { PostrenderEntry, PostrenderPutOptions } from '../types.ts';

/** A stored page's key: `og:a:<path>`. */
export const KEY_NS = 'og:a:';
/** A tag's set of paths: `og:t:<tag>`. */
export const TAG_NS = 'og:t:';

/** Runs one Lua script on the server (`EVAL`), with its keys and its arguments. */
export type RunScript = (script: string, keys: string[], args: string[]) => Promise<unknown>;

// @why the tag sets go first, so a put that fails part way leaves a tag pointing at no page, never a page no tag reaches (test: test/kv-tag-sets.test.ts › a put whose tag write fails leaves no page an invalidation cannot reach)
// @why `TTL` answers -1 for a set with no expiry yet, so a fresh set gets one; `EXPIRE … GT` (Redis 7) would treat it as never expiring (test: test/postrender.test.ts › a longer-lived entry extends the tag set)
/**
 * One put, run whole on the server: each tag set gets the path, and an expiry no shorter than the
 * page's; then the page is stored. KEYS: the page, then each tag set. ARGV: path, ttl, entry.
 */
export const PUT_SCRIPT = `local ttl = tonumber(ARGV[2])
for i = 2, #KEYS do
  redis.call('SADD', KEYS[i], ARGV[1])
  if redis.call('TTL', KEYS[i]) < ttl then redis.call('EXPIRE', KEYS[i], ttl) end
end
redis.call('SET', KEYS[1], ARGV[3], 'EX', ttl)
return 1`;

/** A tag set's members, read and deleted in one step. KEYS: the tag set. */
export const TAKE_TAG_SCRIPT = `local members = redis.call('SMEMBERS', KEYS[1])
redis.call('DEL', KEYS[1])
return members`;

/** Stores `entry` under `key` and files it under each tag, as one script. */
export function put_indexed(
	run: RunScript,
	key: string,
	entry: PostrenderEntry,
	{ ttl, tags }: PostrenderPutOptions
): Promise<unknown> {
	const sets = (tags ?? []).map((tag) => TAG_NS + tag);
	return run(PUT_SCRIPT, [KEY_NS + key, ...sets], [key, String(ttl), JSON.stringify(entry)]);
}

/** Evicts every page filed under `tag`; a page filed after the tag set was taken stays filed. */
export async function evict_tag(
	run: RunScript,
	del: (keys: string[]) => Promise<unknown>,
	tag: string
): Promise<string[]> {
	const members = (await run(TAKE_TAG_SCRIPT, [TAG_NS + tag], [])) as string[];
	if (members.length) await del(members.map((m) => KEY_NS + m));
	return members;
}

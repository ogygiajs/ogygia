import type { PostrenderEntry, PostrenderPutOptions } from '../types.ts';
import { OgygiaError } from '../messages.ts';

/** A stored page's key: `og:a:<path>`. */
export const KEY_NS = 'og:a:';
/** A tag's set of paths: `og:t:<tag>`. */
export const TAG_NS = 'og:t:';

/** Runs one Lua script on the server (`EVAL`), with its keys and its arguments. */
export type RunScript = (script: string, keys: string[], args: string[]) => Promise<unknown>;

const FILED_NS = 'og:g:';

// @why the tag sets go first, so a put that fails part way leaves a tag pointing at no page, never a page no tag reaches (test: test/kv-tag-sets.test.ts › a put whose tag write fails leaves no page an invalidation cannot reach)
// @why `TTL` answers -1 for a set with no expiry yet, so a fresh set gets one; `EXPIRE … GT` (Redis 7) would treat it as never expiring (test: test/postrender.test.ts › a longer-lived entry extends the tag set)
/**
 * One put, run whole on the server: each tag set gets the path, and an expiry no shorter than the
 * page's; the page's own list (`og:g:<path>`) is rewritten to name exactly those sets, with an
 * empty member so a page that read none still has one, and the same expiry as the page; then the
 * page is stored. KEYS: the page, its list, then each tag set. ARGV: path, ttl, entry.
 */
export const PUT_SCRIPT = `local ttl = tonumber(ARGV[2])
redis.call('DEL', KEYS[2])
redis.call('SADD', KEYS[2], '')
for i = 3, #KEYS do
  redis.call('SADD', KEYS[i], ARGV[1])
  if redis.call('TTL', KEYS[i]) < ttl then redis.call('EXPIRE', KEYS[i], ttl) end
  redis.call('SADD', KEYS[2], KEYS[i])
end
redis.call('EXPIRE', KEYS[2], ttl)
redis.call('SET', KEYS[1], ARGV[3], 'EX', ttl)
return 1`;

// @why the pages go in the same script as their tag set, so a connection lost after it leaves no page stored that a retry cannot find (test: test/kv-tag-sets.test.ts › a tag eviction whose connection drops after the take leaves no tagged page stored)
// @why a list counts only when it expires with the page, so a copy an older build stored without one is still cleared (test: test/postrender.test.ts › a page an older build stored over a newer one's is cleared by the source it read)
/**
 * One tag eviction, run whole on the server: a page in the tag set is deleted unless its own list
 * was written with it (the same expiry, to the millisecond) and does not name the set: a set keeps a
 * page it no longer reads until the set expires, and the list tells it apart. Then the set is
 * deleted; the paths taken are returned for the edges to purge. A server that does not freeze time
 * in a script (before Redis 7) can see the two expiries a millisecond apart: that page is cleared
 * too. KEYS: the tag set. ARGV: the page key prefix, the list key prefix.
 */
export const TAKE_TAG_SCRIPT = `local taken = {}
for _, m in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  local page, list = ARGV[1] .. m, ARGV[2] .. m
  local left = redis.call('PTTL', page)
  if left < 0 or left ~= redis.call('PTTL', list) or redis.call('SISMEMBER', list, KEYS[1]) == 1 then
    redis.call('DEL', page)
    taken[#taken + 1] = m
  end
end
redis.call('DEL', KEYS[1])
return taken`;

const SCRIPTS_REFUSED_RE = /\b(?:NOPERM|NOSCRIPT)\b|unknown command .?eval/i;

function scripted(run: RunScript, client: string): RunScript {
	return (script, keys, args) =>
		run(script, keys, args).catch((error: unknown) => {
			const said = error instanceof Error ? error.message : String(error);
			if (!SCRIPTS_REFUSED_RE.test(said)) throw error;
			throw new OgygiaError('postrender_store_client_missing', {
				client,
				commands: `permission to run Lua scripts (EVAL); the server answered: ${said}`
			});
		});
}

/** Stores `entry` under `key` and files it under exactly the tags it read, as one script. */
export function put_indexed(
	run: RunScript,
	client: string,
	key: string,
	entry: PostrenderEntry,
	{ ttl, tags }: PostrenderPutOptions
): Promise<unknown> {
	const sets = (tags ?? []).map((tag) => TAG_NS + tag);
	return scripted(run, client)(
		PUT_SCRIPT,
		[KEY_NS + key, FILED_NS + key, ...sets],
		[key, String(ttl), JSON.stringify(entry)]
	);
}

/** Evicts every page whose stored copy read `tag` and returns their paths; a page filed after stays filed. */
export async function evict_tag(run: RunScript, client: string, tag: string): Promise<string[]> {
	return (await scripted(run, client)(
		TAKE_TAG_SCRIPT,
		[TAG_NS + tag],
		[KEY_NS, FILED_NS]
	)) as string[];
}

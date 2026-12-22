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
 * One put, run whole on the server: the page leaves each tag set its own list names that this
 * render did not read; each set it read gets the path, and an expiry no shorter than the page's;
 * the list is rewritten, kept as long as the longest of those sets, so a later put still finds a
 * set after the page itself expired; then the page is stored. KEYS: the page, its list, then each
 * tag set. ARGV: path, ttl, entry.
 */
export const PUT_SCRIPT = `local ttl = tonumber(ARGV[2])
local read = {}
for i = 3, #KEYS do read[KEYS[i]] = true end
for _, set in ipairs(redis.call('SMEMBERS', KEYS[2])) do
  if not read[set] then redis.call('SREM', set, ARGV[1]) end
end
redis.call('DEL', KEYS[2])
local keep = ttl
for i = 3, #KEYS do
  redis.call('SADD', KEYS[i], ARGV[1])
  local left = redis.call('TTL', KEYS[i])
  if left < ttl then redis.call('EXPIRE', KEYS[i], ttl) elseif left > keep then keep = left end
  redis.call('SADD', KEYS[2], KEYS[i])
end
if #KEYS > 2 then redis.call('EXPIRE', KEYS[2], keep) end
redis.call('SET', KEYS[1], ARGV[3], 'EX', ttl)
return 1`;

// @why the pages go in the same script as their tag set, so a connection lost after it leaves no page stored that a retry cannot find (test: test/kv-tag-sets.test.ts › a tag eviction whose connection drops after the take leaves no tagged page stored)
/**
 * One tag eviction, run whole on the server: each page in the tag set is deleted, then the set;
 * the paths are returned for the edges to purge. KEYS: the tag set. ARGV: the page key prefix.
 */
export const TAKE_TAG_SCRIPT = `local members = redis.call('SMEMBERS', KEYS[1])
for _, m in ipairs(members) do redis.call('DEL', ARGV[1] .. m) end
redis.call('DEL', KEYS[1])
return members`;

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

/** Evicts every page filed under `tag` and returns their paths; a page filed after stays filed. */
export async function evict_tag(run: RunScript, client: string, tag: string): Promise<string[]> {
	return (await scripted(run, client)(TAKE_TAG_SCRIPT, [TAG_NS + tag], [KEY_NS])) as string[];
}

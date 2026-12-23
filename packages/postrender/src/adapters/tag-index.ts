import type { PostrenderEntry, PostrenderPutOptions } from '../types.ts';
import { OgygiaError } from '../messages.ts';
import { ticket_of, type Ticket } from '../ticket.ts';

/** A stored page's key: `og:a:<path>`. */
export const KEY_NS = 'og:a:';
/** A tag's set of paths: `og:t:<tag>`. */
export const TAG_NS = 'og:t:';

/** Runs one Lua script on the server (`EVAL`), with its keys and its arguments. */
export type RunScript = (script: string, keys: string[], args: string[]) => Promise<unknown>;

const FILED_NS = 'og:g:';
/** A taken-back put's fence: `og:f:<id>`, kept until the put's page would have expired. */
export const FENCE_NS = 'og:f:';

// @why the tag sets go first, so a put that fails part way leaves a tag pointing at no page, never a page no tag reaches (test: test/kv-tag-sets.test.ts › a put whose tag write fails leaves no page an invalidation cannot reach)
// @why `PTTL` answers -1 for a set with no expiry yet, so a fresh set gets one; `PEXPIREAT … GT` (Redis 7) would treat it as never expiring (test: test/postrender.test.ts › a longer-lived entry extends the tag set)
// @why the page expires at the put's own time, never a TTL counted from when it lands, so a put that lands after its fence expired lands expired (test: test/postrender.test.ts › a put that lands after its fence expired stores nothing (#3089))
// @why the expiry is tried on the free fence key before anything else is written, so an expired put leaves the page stored before it as it was (test: test/postrender.test.ts › a put that arrives expired leaves the page stored before it, and that page’s sources, as they were (#3089))
/**
 * One put, run whole on the server. It lands nothing, and answers 0, when its put was taken back
 * (its fence key exists); it lands nothing, and answers -1, when its page has already expired.
 * Else each tag set gets the path, and an expiry no earlier than the page's; the page's own list
 * (`og:g:<path>`) is rewritten to name exactly those sets, with an empty member so a page that read
 * none still has one, and the same expiry as the page; then the page is stored, and it answers 1.
 * Expiries are wall-clock ms (`PEXPIREAT`). KEYS: the page, its list, its fence, then each tag set.
 * ARGV: path, the ms it expires at, entry.
 */
export const PUT_SCRIPT = `if redis.call('EXISTS', KEYS[3]) == 1 then return 0 end
local at = tonumber(ARGV[2])
redis.call('SET', KEYS[3], '')
redis.call('PEXPIREAT', KEYS[3], at)
local left = redis.call('PTTL', KEYS[3])
redis.call('DEL', KEYS[3])
if left <= 0 then return -1 end
redis.call('DEL', KEYS[2])
redis.call('SADD', KEYS[2], '')
redis.call('PEXPIREAT', KEYS[2], at)
for i = 4, #KEYS do
  redis.call('SADD', KEYS[i], ARGV[1])
  if redis.call('PTTL', KEYS[i]) < left then redis.call('PEXPIREAT', KEYS[i], at) end
  redis.call('SADD', KEYS[2], KEYS[i])
end
redis.call('SET', KEYS[1], ARGV[3])
redis.call('PEXPIREAT', KEYS[1], at)
return 1`;

/**
 * One put's fence, run whole on the server: set, to expire when the put's page would. A put that
 * lands after finds it and lands nothing; one that lands after it expired lands expired. KEYS: the
 * fence. ARGV: the ms the put's page expires at.
 */
export const FENCE_SCRIPT = `redis.call('SET', KEYS[1], '1')
redis.call('PEXPIREAT', KEYS[1], tonumber(ARGV[1]))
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

/** Stores `entry` under `key` until its ticket's time, filed under exactly the tags it read, as one
 *  script; nothing lands once the put was taken back. A page that has expired before the script
 *  runs throws `postrender_put_expired`: nothing is stored, and the app's clock is behind. */
export async function put_indexed(
	run: RunScript,
	client: string,
	key: string,
	entry: PostrenderEntry,
	options: PostrenderPutOptions
): Promise<void> {
	const ticket = ticket_of(options);
	const sets = (options.tags ?? []).map((tag) => TAG_NS + tag);
	const landed = await scripted(run, client)(
		PUT_SCRIPT,
		[KEY_NS + key, FILED_NS + key, FENCE_NS + ticket.id, ...sets],
		[key, String(ticket.until), JSON.stringify(entry)]
	);
	if (Number(landed) === -1)
		throw new OgygiaError('postrender_put_expired', { client, key, ttl: options.ttl });
}

/** Fences the put `ticket` names, so it never lands after. */
export async function fence_put(run: RunScript, client: string, ticket: Ticket): Promise<void> {
	await scripted(run, client)(FENCE_SCRIPT, [FENCE_NS + ticket.id], [String(ticket.until)]);
}

/** Evicts every page whose stored copy read `tag` and returns their paths; a page filed after stays filed. */
export async function evict_tag(run: RunScript, client: string, tag: string): Promise<string[]> {
	return (await scripted(run, client)(
		TAKE_TAG_SCRIPT,
		[TAG_NS + tag],
		[KEY_NS, FILED_NS]
	)) as string[];
}

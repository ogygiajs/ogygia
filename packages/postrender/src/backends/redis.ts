/**
 * The backend Valkey and Upstash share (§11.1, §29.4): every write is one Lua script, so the
 * compare (`written`, build, host) and the set are atomic and `Once` holds. Entries are indexed by
 * resource id (a set per id, and one sorted set of ids for prefix evicts by `ZRANGEBYLEX`) and by
 * tag (a set per tag): no key scans. Every key of one backend is under one hash tag, so a cluster
 * keeps a script's keys in one slot.
 *
 * @packageDocumentation
 */
import { clock } from '@ogygia/machine';
import { bug } from 'anumana/code';
import type { Backend, BackendCaps, MetaStore, PageEntry, VaryEntry } from '../types.ts';
import { defineBackend, expired, not_written } from './define.ts';

/** Runs one script: `keys` and `args` as `EVAL` takes them. */
export type RunScript = (script: string, keys: string[], args: string[]) => Promise<unknown>;

// @why Valkey sends these error replies before a script runs, so nothing was written (test: test/comments-a-backends.test.ts › a Valkey write refused before its script runs is a write that kept nothing; another error is not)
const REFUSED_BEFORE_SCRIPT_RE =
	/^(?:OOM|READONLY|NOSCRIPT|NOPERM|BUSY|MASTERDOWN|LOADING|MISCONF)\b/;
const IDS_PER_EVICT_SCRIPT = 256;
const ENDED_IDS_SWEPT_PER_PUT = 32;

export const PUT_LUA: string = `
local cur = redis.call('GET', KEYS[1])
if cur and ARGV[4] ~= '' then
	local ok, old = pcall(cjson.decode, cur)
	if ok and old.e and old.e.build == ARGV[5] and old.e.host == ARGV[6] and tonumber(old.e.written) >= tonumber(ARGV[4]) then
		return 0
	end
end
local ttl = tonumber(ARGV[2])
redis.call('SET', KEYS[1], ARGV[1], 'PX', ttl)
local function keep(k)
	redis.call('SADD', k, KEYS[1])
	if redis.call('PTTL', k) < ttl then redis.call('PEXPIRE', k, ttl) end
end
keep(KEYS[2])
redis.call('ZADD', KEYS[3], 0, ARGV[3])
local s = redis.call('ZSCORE', KEYS[4], ARGV[3])
if not s or tonumber(s) < tonumber(ARGV[7]) then redis.call('ZADD', KEYS[4], ARGV[7], ARGV[3]) end
local ended = redis.call('ZRANGEBYSCORE', KEYS[4], '-inf', ARGV[8], 'LIMIT', 0, ${ENDED_IDS_SWEPT_PER_PUT})
for _, id in ipairs(ended) do
	redis.call('ZREM', KEYS[3], id)
	redis.call('ZREM', KEYS[4], id)
end
for i = 5, #KEYS do keep(KEYS[i]) end
return 1
`;

/** Evicts the entries of the given id sets or tag sets (KEYS); ARGV[1] the backend's prefix, and
 *  ARGV[i + 1] the tag KEYS[i] is the set of ('' for an id set). A tag set's member is deleted only
 *  while its stored copy carries that tag: a put never takes its key out of the sets an earlier
 *  copy was filed under, so the copy says what its render read (#3086). A copy that does not parse
 *  or names no tags is deleted. Returns the resource ids of the entries it deleted. */
export const EVICT_SETS_LUA: string = `
local out = {}
local seen = {}
for i, set in ipairs(KEYS) do
	local tag = ARGV[i + 1] or ''
	for _, k in ipairs(redis.call('SMEMBERS', set)) do
		local cur = redis.call('GET', k)
		if cur then
			local ok, kept = pcall(cjson.decode, cur)
			local its = tag == '' or not ok or type(kept) ~= 'table' or type(kept.tags) ~= 'table'
			if not its then
				for _, t in ipairs(kept.tags) do
					if t == tag then
						its = true
						break
					end
				end
			end
			if its then
				if ok and type(kept) == 'table' and kept.id and not seen[kept.id] then
					seen[kept.id] = true
					out[#out + 1] = kept.id
				end
				redis.call('DEL', k)
			end
		end
	end
	redis.call('DEL', set)
end
return out
`;

/** The ids under a prefix, at most ARGV[2] of them (`ZRANGEBYLEX` on the id index). */
export const IDS_LUA: string = `
return redis.call('ZRANGEBYLEX', KEYS[1], '[' .. ARGV[1], '[' .. ARGV[1] .. '\\255', 'LIMIT', 0, tonumber(ARGV[2]))
`;

/** Drops ids from the id index (KEYS[1] the lex index, KEYS[2] the expiry index), each ARGV[i]
 *  only while its id set KEYS[i + 2] no longer exists: a put that landed after the evict deleted
 *  the set has filed it again, so its id stays where a prefix evict finds it (#3276). */
export const UNINDEX_LUA: string = `
for i, id in ipairs(ARGV) do
	if redis.call('EXISTS', KEYS[i + 2]) == 0 then
		redis.call('ZREM', KEYS[1], id)
		redis.call('ZREM', KEYS[2], id)
	end
end
return #ARGV
`;

export const META_PUT_LUA: string = `
if ARGV[3] == '1' then
	local r = redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2])
	if r then return 1 end
	return 0
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return 1
`;

/** A fenced release: deletes only while the value is still ARGV[1] (or unconditionally when no
 *  value is given, ARGV[2] = '0'). */
export const META_DELETE_LUA: string = `
if ARGV[2] == '1' and redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])
`;

export const GET_LUA: string = `return redis.call('GET', KEYS[1])`;
export const SMEMBERS_LUA: string = `return redis.call('SMEMBERS', KEYS[1])`;

export interface RedisBackendOptions {
	readonly name: string;
	readonly run: RunScript;
	/** Every key starts with it. Default `{og}:`: the braces are a cluster hash tag. */
	readonly prefix?: string;
	readonly caps: BackendCaps;
	readonly now?: () => number;
}

type Kept<E> = { e: VaryEntry<E>; id: string; tags: readonly string[] };

/** Whether a rejection from the server says nothing was written. */
export const is_not_written_reply = (error: unknown): boolean =>
	error instanceof Error && REFUSED_BEFORE_SCRIPT_RE.test(error.message);

export function redis_backend<E = PageEntry>(o: RedisBackendOptions): Backend<E> {
	const p = o.prefix ?? '{og}:';
	const now = o.now ?? (() => clock.wall());
	const k_entry = (key: string): string => `${p}e:${key}`;
	const k_id = (id: string): string => `${p}i:${id}`;
	const k_tag = (tag: string): string => `${p}t:${tag}`;
	const k_meta = (key: string): string => `${p}m:${key}`;
	const k_ids = `${p}ids`;
	const k_idx = `${p}idx`;
	const run = o.run;

	const evict_sets = async (
		sets: string[],
		tag_of_each_set?: readonly string[]
	): Promise<string[]> => {
		if (sets.length === 0) return [];
		const of = tag_of_each_set ?? sets.map(() => '');
		const out = (await run(EVICT_SETS_LUA, sets, [p, ...of])) as string[] | null;
		return out ?? [];
	};

	const meta: MetaStore = {
		get: async (key) => ((await run(GET_LUA, [k_meta(key)], [])) as string | null) ?? null,
		put: async (key, value, m) =>
			Number(
				await run(
					META_PUT_LUA,
					[k_meta(key)],
					[value, String(Math.max(1, Math.ceil(m.ttl * 1000))), m.ifAbsent ? '1' : '0']
				)
			) === 1,
		delete: async (key, if_value) =>
			Number(
				await run(
					META_DELETE_LUA,
					[k_meta(key)],
					[if_value ?? '', if_value === undefined ? '0' : '1']
				)
			) === 1
	};

	return defineBackend<E>({
		name: o.name,
		caps: o.caps,
		meta,
		async get(key) {
			const raw = (await run(GET_LUA, [k_entry(key)], [])) as string | null;
			if (!raw) return null;
			let kept: Kept<E>;
			try {
				kept = JSON.parse(raw) as Kept<E>;
				// oxlint-disable-next-line ogygia/no-silent-failures -- an entry that does not parse is a miss: the page renders again and replaces it
			} catch {
				return null;
			}
			return expired(kept.e, now()) ? null : kept.e;
		},
		async put(key, entry, opts) {
			const ttl = Math.max(1, Math.min(Math.ceil(opts.ttl), entry.expires - now()));
			const ends = now() + ttl;
			try {
				const r = await run(
					PUT_LUA,
					[
						k_entry(key),
						k_id(opts.id),
						k_ids,
						k_idx,
						...(bug('tag_set_first_dropped') ? opts.tags.slice(1) : opts.tags).map(k_tag)
					],
					[
						JSON.stringify({ e: entry, id: opts.id, tags: opts.tags } satisfies Kept<E>),
						String(ttl),
						opts.id,
						opts.ifOlderThan === undefined ? '' : String(opts.ifOlderThan),
						entry.build,
						entry.host,
						String(ends),
						String(now())
					]
				);
				return Number(r) === 1;
			} catch (error) {
				if (is_not_written_reply(error))
					throw not_written(`${o.name}: the server refused the write`, error);
				throw error;
			}
		},
		async evict(sel) {
			if ('tags' in sel) return evict_sets(sel.tags.map(k_tag), sel.tags);
			if ('ids' in sel) {
				const out = await evict_sets(sel.ids.map(k_id));
				await run(
					UNINDEX_LUA,
					[k_ids, k_idx, ...(bug('evict_unindex_race') ? [] : sel.ids.map(k_id))],
					[...sel.ids]
				);
				return out;
			}
			const out: string[] = [];
			for (;;) {
				const ids = ((await run(IDS_LUA, [k_ids], [sel.idPrefix, String(IDS_PER_EVICT_SCRIPT)])) ??
					[]) as string[];
				if (ids.length === 0) return out;
				out.push(...(await evict_sets(ids.map(k_id))));
				await run(
					UNINDEX_LUA,
					[k_ids, k_idx, ...(bug('evict_unindex_race') ? [] : ids.map(k_id))],
					ids
				);
				if (ids.length < IDS_PER_EVICT_SCRIPT) return [...new Set(out)];
			}
		},
		async *keys(id) {
			const members = ((await run(SMEMBERS_LUA, [k_id(id)], [])) ?? []) as string[];
			for (const m of members) yield m.slice(`${p}e:`.length);
		}
	});
}

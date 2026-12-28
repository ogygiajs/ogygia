// A Valkey server in memory for the tests of the backend Valkey and Upstash share
// (src/backends/redis.ts). Each of its scripts is run as the server runs it: whole, nothing else
// landing in between, by its own copy of what the script does, command by command. The fake knows
// each script by identity, never by its text, so a change to an exported script's text passes these
// tests until the copy here is changed with it (#3088): the copy and the script sit side by side
// in review.
import {
	EVICT_SETS_LUA,
	GET_LUA,
	IDS_LUA,
	META_DELETE_LUA,
	META_PUT_LUA,
	PUT_LUA,
	SMEMBERS_LUA,
	UNINDEX_LUA,
	type RunScript
} from '../src/backends/redis.ts';

/** How many ended ids one put clears from the id index (redis.ts `ENDED_IDS_SWEPT_PER_PUT`). */
const SWEEP = 32;

type Str = { kind: 'str'; value: string; until: number };
type SetV = { kind: 'set'; members: Set<string>; until: number };
type ZSet = { kind: 'zset'; scores: Map<string, number>; until: number };

export interface RedisFake {
	/** Runs one script, as `EVAL` does. */
	readonly run: RunScript;
	/** Runs one script at once: what it answers. */
	run_now(script: string, keys: string[], args: string[]): unknown;
	/** `SET key value PX ms`. */
	set(key: string, value: string, ms: number): void;
	/** `SADD key member`, and an expiry no shorter than `ms` (the put script's `keep`). */
	sadd(key: string, member: string, ms: number): void;
	/** A string key's value, or null. */
	get(key: string): string | null;
	/** A set's members (empty when there is none). */
	members(key: string): string[];
	/** Every key the server holds now. */
	keys(): string[];
}

/** A fake server on the clock `now` (ms). */
export function redisFake(now: () => number = Date.now): RedisFake {
	const data = new Map<string, Str | SetV | ZSet>();
	const live = (key: string): Str | SetV | ZSet | undefined => {
		const v = data.get(key);
		if (v !== undefined && v.until <= now()) {
			data.delete(key);
			return undefined;
		}
		return v;
	};
	const GET = (key: string): string | null => {
		const v = live(key);
		return v?.kind === 'str' ? v.value : null;
	};
	const SET_PX = (key: string, value: string, ms: number): void =>
		void data.set(key, { kind: 'str', value, until: now() + ms });
	const DEL = (key: string): void => void data.delete(key);
	const set_of = (key: string): SetV => {
		const v = live(key);
		if (v?.kind === 'set') return v;
		const s: SetV = { kind: 'set', members: new Set(), until: Infinity };
		data.set(key, s);
		return s;
	};
	const SMEMBERS = (key: string): string[] => {
		const v = live(key);
		return v?.kind === 'set' ? [...v.members] : [];
	};
	const zset_of = (key: string): ZSet => {
		const v = live(key);
		if (v?.kind === 'zset') return v;
		const z: ZSet = { kind: 'zset', scores: new Map(), until: Infinity };
		data.set(key, z);
		return z;
	};
	const ZREM = (key: string, member: string): void => {
		const v = live(key);
		if (v?.kind === 'zset') v.scores.delete(member);
	};
	/** `PTTL`: -1 for a key with no expiry, -2 for none. */
	const PTTL = (key: string): number => {
		const v = live(key);
		if (v === undefined) return -2;
		return v.until === Infinity ? -1 : v.until - now();
	};
	const PEXPIRE = (key: string, ms: number): void => {
		const v = live(key);
		if (v !== undefined) v.until = now() + ms;
	};
	const decode = (raw: string): Record<string, unknown> | null => {
		try {
			return JSON.parse(raw) as Record<string, unknown>;
			// oxlint-disable-next-line ogygia/no-silent-failures -- as the script's `pcall(cjson.decode, …)`: a value that does not parse is skipped
		} catch {
			return null;
		}
	};

	const scripts = new Map<string, (keys: string[], args: string[]) => unknown>([
		[
			PUT_LUA,
			(keys, args) => {
				const cur = GET(keys[0]!);
				if (cur !== null && args[3] !== '') {
					const old = decode(cur)?.e as Record<string, unknown> | undefined;
					if (
						old !== undefined &&
						old.build === args[4] &&
						old.host === args[5] &&
						Number(old.written) >= Number(args[3])
					)
						return 0;
				}
				const ttl = Number(args[1]);
				SET_PX(keys[0]!, args[0]!, ttl);
				const keep = (k: string): void => {
					set_of(k).members.add(keys[0]!);
					if (PTTL(k) < ttl) PEXPIRE(k, ttl);
				};
				keep(keys[1]!);
				zset_of(keys[2]!).scores.set(args[2]!, 0);
				const idx = zset_of(keys[3]!);
				const s = idx.scores.get(args[2]!);
				if (s === undefined || s < Number(args[6])) idx.scores.set(args[2]!, Number(args[6]));
				const ended = [...idx.scores]
					.filter(([, score]) => score <= Number(args[7]))
					.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1))
					.slice(0, SWEEP)
					.map(([id]) => id);
				for (const id of ended) {
					ZREM(keys[2]!, id);
					ZREM(keys[3]!, id);
				}
				for (const k of keys.slice(4)) keep(k);
				return 1;
			}
		],
		[
			EVICT_SETS_LUA,
			(keys, args) => {
				const out: string[] = [];
				const seen = new Set<string>();
				for (const [i, set] of keys.entries()) {
					const tag = args[i + 1] ?? '';
					for (const k of SMEMBERS(set)) {
						const cur = GET(k);
						if (cur === null) continue;
						const kept = decode(cur);
						const tags = kept?.tags;
						if (tag !== '' && Array.isArray(tags) && !tags.includes(tag)) continue;
						const id = kept?.id;
						if (typeof id === 'string' && !seen.has(id)) {
							seen.add(id);
							out.push(id);
						}
						DEL(k);
					}
					DEL(set);
				}
				return out;
			}
		],
		[
			IDS_LUA,
			(keys, args) => {
				const v = live(keys[0]!);
				if (v?.kind !== 'zset') return [];
				return [...v.scores.keys()]
					.filter((id) => id.startsWith(args[0]!))
					.sort()
					.slice(0, Number(args[1]));
			}
		],
		[
			UNINDEX_LUA,
			(keys, args) => {
				for (const [i, id] of args.entries()) {
					if (live(keys[i + 2]!) !== undefined) continue;
					ZREM(keys[0]!, id);
					ZREM(keys[1]!, id);
				}
				return args.length;
			}
		],
		[
			META_PUT_LUA,
			(keys, args) => {
				if (args[2] === '1') {
					if (GET(keys[0]!) !== null) return 0;
					SET_PX(keys[0]!, args[0]!, Number(args[1]));
					return 1;
				}
				SET_PX(keys[0]!, args[0]!, Number(args[1]));
				return 1;
			}
		],
		[
			META_DELETE_LUA,
			(keys, args) => {
				if (args[1] === '1' && GET(keys[0]!) !== args[0]) return 0;
				const had = live(keys[0]!) !== undefined;
				DEL(keys[0]!);
				return had ? 1 : 0;
			}
		],
		[GET_LUA, (keys) => GET(keys[0]!)],
		[SMEMBERS_LUA, (keys) => SMEMBERS(keys[0]!)]
	]);

	const run_now = (script: string, keys: string[], args: string[]): unknown => {
		const run = scripts.get(script);
		if (run === undefined)
			throw new Error(`redis-fake: a script it does not know; copy what it does here:\n${script}`);
		return run(keys, args);
	};
	return {
		run: async (script, keys, args) => run_now(script, keys, args),
		run_now,
		set: SET_PX,
		sadd(key, member, ms) {
			set_of(key).members.add(member);
			if (PTTL(key) < ms) PEXPIRE(key, ms);
		},
		get: GET,
		members: SMEMBERS,
		keys: () => [...data.keys()].filter((k) => live(k) !== undefined)
	};
}

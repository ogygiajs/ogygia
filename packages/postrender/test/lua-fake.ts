// What the key-value stores' two Lua scripts do, command by command, for the fake servers of the
// tests (the REAL server lane in postrender.test.ts runs the scripts themselves). A script runs
// whole, as EVAL does: `call` must answer at once, so nothing else lands in between; and it stops
// at the first command that throws, as a Lua error does.
import { PUT_SCRIPT, TAKE_TAG_SCRIPT } from '../src/adapters/tag-index.ts';

/** One command on the fake server, answered at once. */
export type Call = (cmd: string, ...args: string[]) => unknown;

/** Runs `script` with `keys` and `args` on the fake server `call` speaks to. */
export function run_script(call: Call, script: string, keys: string[], args: string[]): unknown {
	if (script === PUT_SCRIPT) {
		const ttl = Number(args[1]);
		const [page, list, ...sets] = keys;
		call('DEL', list);
		call('SADD', list, '');
		for (const set of sets) {
			call('SADD', set, args[0]);
			if (Number(call('TTL', set)) < ttl) call('EXPIRE', set, String(ttl));
			call('SADD', list, set);
		}
		call('EXPIRE', list, String(ttl));
		call('SET', page, args[2], 'EX', String(ttl));
		return 1;
	}
	if (script === TAKE_TAG_SCRIPT) {
		const taken: string[] = [];
		for (const m of call('SMEMBERS', keys[0]) as string[]) {
			const page = args[0] + m;
			const list = args[1] + m;
			const left = Number(call('PTTL', page));
			if (
				left < 0 ||
				left !== Number(call('PTTL', list)) ||
				Number(call('SISMEMBER', list, keys[0])) === 1
			) {
				call('DEL', page);
				taken.push(m);
			}
		}
		call('DEL', keys[0]);
		return taken;
	}
	throw new Error(`lua-fake: a script it does not know; teach run_script what it does:\n${script}`);
}

/** EVAL's arguments as ioredis and the REST API send them: numkeys, the keys, then the args. */
export function eval_args(rest: unknown[]): { keys: string[]; args: string[] } {
	const parts = rest.map(String);
	const n = Number(parts[0]);
	return { keys: parts.slice(1, 1 + n), args: parts.slice(1 + n) };
}

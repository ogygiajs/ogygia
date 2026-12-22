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
		const [page, filed, ...sets] = keys;
		for (const set of call('SMEMBERS', filed) as string[])
			if (!sets.includes(set)) call('SREM', set, args[0]);
		call('DEL', filed);
		let keep = ttl;
		for (const set of sets) {
			call('SADD', set, args[0]);
			const left = Number(call('TTL', set));
			if (left < ttl) call('EXPIRE', set, String(ttl));
			else if (left > keep) keep = left;
			call('SADD', filed, set);
		}
		if (sets.length) call('EXPIRE', filed, String(keep));
		call('SET', page, args[2], 'EX', String(ttl));
		return 1;
	}
	if (script === TAKE_TAG_SCRIPT) {
		const members = call('SMEMBERS', keys[0]) as string[];
		for (const m of members) call('DEL', args[0] + m);
		call('DEL', keys[0]);
		return members;
	}
	throw new Error(`lua-fake: a script it does not know; teach run_script what it does:\n${script}`);
}

/** EVAL's arguments as ioredis and the REST API send them: numkeys, the keys, then the args. */
export function eval_args(rest: unknown[]): { keys: string[]; args: string[] } {
	const parts = rest.map(String);
	const n = Number(parts[0]);
	return { keys: parts.slice(1, 1 + n), args: parts.slice(1 + n) };
}

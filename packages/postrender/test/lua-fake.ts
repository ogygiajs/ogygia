// What the key-value stores' Lua scripts do, command by command, for the fake servers of the
// tests (the REAL server lane in postrender.test.ts runs the scripts themselves). A script runs
// whole, as EVAL does: `call` must answer at once, so nothing else lands in between; and it stops
// at the first command that throws, as a Lua error does. Each copy names the commands its script's
// text calls, in order, and is refused when the text calls others: a script whose text drops or
// moves a command fails here (its conditions are still the copy's own, #3088).
import { PUT_SCRIPT, RETRACT_SCRIPT, TAKE_TAG_SCRIPT } from '../src/adapters/tag-index.ts';

/** One command on the fake server, answered at once. */
export type Call = (cmd: string, ...args: string[]) => unknown;

/** Runs `script` with `keys` and `args` on the fake server `call` speaks to. */
export function run_script(call: Call, script: string, keys: string[], args: string[]): unknown {
	if (script === PUT_SCRIPT) {
		calls_in(script, PUT_CALLS);
		const [page, list, fence, ...sets] = keys;
		if (Number(call('EXISTS', fence)) === 1) return 0;
		const at = args[1];
		call('DEL', list);
		call('SADD', list, '');
		call('PEXPIREAT', list, at);
		const left = Number(call('PTTL', list));
		if (left <= 0) return 0;
		for (const set of sets) {
			call('SADD', set, args[0]);
			if (Number(call('PTTL', set)) < left) call('PEXPIREAT', set, at);
			call('SADD', list, set);
		}
		call('SET', page, args[2]);
		call('PEXPIREAT', page, at);
		return 1;
	}
	if (script === RETRACT_SCRIPT) {
		calls_in(script, RETRACT_CALLS);
		call('SET', keys[1], '1');
		call('PEXPIREAT', keys[1], args[0]);
		call('DEL', keys[0]);
		return 1;
	}
	if (script === TAKE_TAG_SCRIPT) {
		calls_in(script, TAKE_CALLS);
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

const PUT_CALLS = [
	'EXISTS',
	'DEL',
	'SADD',
	'PEXPIREAT',
	'PTTL',
	'SADD',
	'PTTL',
	'PEXPIREAT',
	'SADD',
	'SET',
	'PEXPIREAT'
];
const RETRACT_CALLS = ['SET', 'PEXPIREAT', 'DEL'];
const TAKE_CALLS = ['SMEMBERS', 'PTTL', 'PTTL', 'SISMEMBER', 'DEL', 'DEL'];
const REDIS_CALL_G = /redis\.call\('([A-Z]+)'/g;

/** Throws unless `script`'s text calls exactly `copied`, in order: what the fake's copy runs. */
function calls_in(script: string, copied: string[]): void {
	const called = [...script.matchAll(REDIS_CALL_G)].map((m) => m[1]);
	if (called.join(' ') !== copied.join(' '))
		throw new Error(
			`lua-fake: the script calls ${called.join(' ')}, its copy here ${copied.join(' ')}; make the copy do what the script does`
		);
}

/** EVAL's arguments as ioredis and the REST API send them: numkeys, the keys, then the args. */
export function eval_args(rest: unknown[]): { keys: string[]; args: string[] } {
	const parts = rest.map(String);
	const n = Number(parts[0]);
	return { keys: parts.slice(1, 1 + n), args: parts.slice(1 + n) };
}

// What the key-value stores' Lua scripts do, command by command, for the fake servers of the
// tests (the REAL server lane in postrender.test.ts runs the scripts themselves). A script runs
// whole, as EVAL does: `call` must answer at once, so nothing else lands in between; and it stops
// at the first command that throws, as a Lua error does.
//
// Each script's copy is one function below, and is refused unless its own `call(...)` sites name
// the same commands, in the same order, as the script text's `redis.call(...)` sites, both read as
// code: comments are skipped, and a call written inside a string is no call. A command added to,
// dropped from or moved in either one fails every test that runs the script here. What that cannot
// see stays the copy's own: a changed condition, argument, or KEYS/ARGV index (#3088).
import { FENCE_SCRIPT, PUT_SCRIPT, TAKE_TAG_SCRIPT } from '../src/adapters/tag-index.ts';

/** One command on the fake server, answered at once. */
export type Call = (cmd: string, ...args: string[]) => unknown;

type Copy = (call: Call, keys: string[], args: string[]) => unknown;

function put_copy(call: Call, keys: string[], args: string[]): unknown {
	const [page, list, fence, ...sets] = keys;
	if (Number(call('EXISTS', fence)) === 1) return 0;
	const at = args[1];
	call('SET', fence, '');
	call('PEXPIREAT', fence, at);
	const left = Number(call('PTTL', fence));
	call('DEL', fence);
	if (left <= 0) return -1;
	call('DEL', list);
	call('SADD', list, '');
	call('PEXPIREAT', list, at);
	for (const set of sets) {
		call('SADD', set, args[0]);
		if (Number(call('PTTL', set)) < left) call('PEXPIREAT', set, at);
		call('SADD', list, set);
	}
	call('SET', page, args[2]);
	call('PEXPIREAT', page, at);
	return 1;
}

function fence_copy(call: Call, keys: string[], args: string[]): unknown {
	call('SET', keys[0], '1');
	call('PEXPIREAT', keys[0], args[0]);
	return 1;
}

function take_copy(call: Call, keys: string[], args: string[]): unknown {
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

const COPIES = new Map<string, Copy>([
	[PUT_SCRIPT, put_copy],
	[FENCE_SCRIPT, fence_copy],
	[TAKE_TAG_SCRIPT, take_copy]
]);

/** How a language writes its comments: a line comment's start, and a block comment's ends. */
type Comments = { line: string; block: readonly [string, string] };
const LUA: Comments = { line: '--', block: ['--[[', ']]'] };
const JS: Comments = { line: '//', block: ['/*', '*/'] };

/** `text` as code: comments out, each string literal swapped for `\0<n>\0`, the n-th of `strings`. */
function as_code(text: string, comments: Comments): { code: string; strings: string[] } {
	const strings: string[] = [];
	const code: string[] = [];
	let i = 0;
	while (i < text.length) {
		if (text.startsWith(comments.block[0], i)) {
			const end = text.indexOf(comments.block[1], i + comments.block[0].length);
			i = end < 0 ? text.length : end + comments.block[1].length;
		} else if (text.startsWith(comments.line, i)) {
			const end = text.indexOf('\n', i);
			i = end < 0 ? text.length : end;
		} else if (text[i] === "'" || text[i] === '"' || text[i] === '`') {
			const quote = text[i];
			const value: string[] = [];
			for (i++; i < text.length && text[i] !== quote; i++)
				value.push(text[i] === '\\' ? text[++i] : text[i]);
			i++;
			code.push(`\0${strings.push(value.join('')) - 1}\0`);
		} else code.push(text[i++]);
	}
	return { code: code.join(''), strings };
}

const SCRIPT_CALL_G = /\bredis\.call\(\s*\0(\d+)\0/g;
const COPY_CALL_G = /(?<![.\w$])call\(\s*\0(\d+)\0/g;

/** The commands `text`'s call sites name, in order, read as code in `comments`' language. */
function commands(text: string, comments: Comments, re: RegExp): string {
	const { code, strings } = as_code(text, comments);
	return [...code.matchAll(re)].map((m) => strings[Number(m[1])]).join(' ');
}

/** Throws unless `copy`'s own call sites name the commands `script`'s text calls, in order. */
export function same_calls(script: string, copy: { name: string; toString(): string }): void {
	const called = commands(script, LUA, SCRIPT_CALL_G);
	const copied = commands(copy.toString(), JS, COPY_CALL_G);
	if (called !== copied)
		throw new Error(
			`lua-fake: the script calls ${called}, its copy ${copy.name} ${copied}; make the copy do what the script does`
		);
}

/** Runs `script` with `keys` and `args` on the fake server `call` speaks to. */
export function run_script(call: Call, script: string, keys: string[], args: string[]): unknown {
	const copy = COPIES.get(script);
	if (copy === undefined)
		throw new Error(
			`lua-fake: a script it does not know; teach run_script what it does:\n${script}`
		);
	same_calls(script, copy);
	return copy(call, keys, args);
}

/** EVAL's arguments as ioredis and the REST API send them: numkeys, the keys, then the args. */
export function eval_args(rest: unknown[]): { keys: string[]; args: string[] } {
	const parts = rest.map(String);
	const n = Number(parts[0]);
	return { keys: parts.slice(1, 1 + n), args: parts.slice(1 + n) };
}

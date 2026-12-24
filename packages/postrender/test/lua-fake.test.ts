import { describe, expect, it } from 'vitest';
import { FENCE_SCRIPT, PUT_SCRIPT, TAKE_TAG_SCRIPT } from '../src/adapters/tag-index.ts';
import { run_script, same_calls } from './lua-fake.ts';
import { dedent } from '../../core/src/contract/dedent.ts';

/** A copy as the check reads it: a name, and its source. */
const copy = (source: string) => ({ name: 'decoy_copy', toString: () => source });

const SET_DEL = dedent`
	redis.call('SET', KEYS[1], '1')
	redis.call('DEL', KEYS[1])
	return 1
`;

describe('lua-fake: a copy is held to its script’s commands', () => {
	it('a copy that calls what its script calls, in order, passes', () => {
		expect(() =>
			same_calls(SET_DEL, copy(`function c(call) { call('SET', k, '1'); call("DEL", k); }`))
		).not.toThrow();
	});

	it('a command the script has only in a comment is no call: a copy that runs it is refused', () => {
		const script = dedent`
			redis.call('SET', KEYS[1], '1')
			-- redis.call('DEL', KEYS[1])
			return 1
		`;
		expect(() =>
			same_calls(script, copy(`function c(call) { call('SET', k, '1'); call('DEL', k); }`))
		).toThrow(/the script calls SET, its copy decoy_copy SET DEL/);
		const block = dedent`
			redis.call('SET', KEYS[1], '1')
			--[[ redis.call('DEL', KEYS[1]) ]]
			return 1
		`;
		expect(() =>
			same_calls(block, copy(`function c(call) { call('SET', k, '1'); call('DEL', k); }`))
		).toThrow(/the script calls SET,/);
	});

	it('a command the copy has only in a comment or a string is no call: the copy is refused', () => {
		for (const source of [
			`function c(call) { call('SET', k, '1'); // call('DEL', k)\n }`,
			`function c(call) { call('SET', k, '1'); /* call('DEL', k) */ }`,
			`function c(call) { call('SET', k, '1'); const s = "call('DEL', k)"; }`
		])
			expect(() => same_calls(SET_DEL, copy(source))).toThrow(/its copy decoy_copy SET;/);
	});

	it('every store script runs through a copy that matches it', () => {
		const call = (cmd: string): unknown => (cmd === 'SMEMBERS' ? [] : 0);
		for (const script of [PUT_SCRIPT, FENCE_SCRIPT, TAKE_TAG_SCRIPT])
			expect(() => run_script(call, script, ['a', 'b', 'c'], ['p', '1', 'e'])).not.toThrow();
	});
});

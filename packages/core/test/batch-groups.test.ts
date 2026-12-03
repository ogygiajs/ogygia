// WHICH HOLES SHARE A BATCH (batches.ts `group_batches`): the one rule the server groups a page's
// early holes by and the runtime's `send_batches` sends by.
import { describe, expect, it } from 'vitest';
import { batchable, group_batches } from '../src/batches.ts';

const at = (path: string, props: string, sig = props, extra = '') =>
	`${path}?id=bbbbbbbbbbbb&props=${props}&exp=9999999999${extra}&sig=${sig}`;

describe('group_batches', () => {
	it('one path in batches of at most 32, in order', () => {
		const many = Array.from({ length: 34 }, (_, i) => at('./__ogygia__', `m${i}`));
		expect(group_batches(many)).toEqual({
			batches: [many.slice(0, 32), many.slice(32)],
			alone: []
		});
	});

	it('one batch per path; a path with one hole goes alone', () => {
		const a = [at('/a/__ogygia__', 'a1'), at('/a/__ogygia__', 'a2')];
		const lone = at('/b/__ogygia__', 'b1');
		expect(group_batches([a[0], lone, a[1]])).toEqual({ batches: [a], alone: [lone] });
	});

	it('a hole that is no region call goes alone', () => {
		const pair = [at('/__ogygia__', 'p1'), at('/__ogygia__', 'p2')];
		expect(group_batches([...pair, '/plugin/answer?thing=1'])).toEqual({
			batches: [pair],
			alone: ['/plugin/answer?thing=1']
		});
	});

	it('a ttl hole goes alone (its GET is cacheable, a batch POST never is)', () => {
		const pair = [at('/__ogygia__', 'p1'), at('/__ogygia__', 'p2')];
		const kept = at('/__ogygia__', 'kept', 'kept', '&ttl=60');
		expect(batchable(kept)).toBe(false);
		expect(group_batches([pair[0], kept, pair[1]])).toEqual({ batches: [pair], alone: [kept] });
	});

	it('one call signed twice (another exp and sig) is asked for once, the first kept', () => {
		const first = at('/__ogygia__', 'same', 'first');
		const second = `/__ogygia__?id=bbbbbbbbbbbb&props=same&exp=9999999990&sig=second`;
		const other = at('/__ogygia__', 'other');
		expect(group_batches([first, second, other])).toEqual({
			batches: [[first, other]],
			alone: []
		});
		expect(group_batches([first, second])).toEqual({ batches: [], alone: [first] });
	});

	it('a hole `rides` turns down goes alone, and leaves its path one hole short', () => {
		const holes = [at('/__ogygia__', 'r1'), at('/__ogygia__', 'r2')];
		expect(group_batches(holes, (e) => e !== holes[1])).toEqual({
			batches: [],
			alone: [holes[1], holes[0]]
		});
	});
});

import { describe, expect, it } from 'vitest';
import { MovesMade, type Move } from './anumana/moves-made.ts';
import { StepMap } from './anumana/step-map.ts';

/** `steps`, where reading steps more than `most` times throws: a walk that never ends fails. */
function read_at_most(
	most: number,
	steps: Record<string, readonly string[]>
): Record<string, readonly string[]> {
	let reads = 0;
	return new Proxy(steps, {
		get(target, s) {
			if (++reads > most) throw new Error(`steps read more than ${most} times`);
			return target[s as string];
		}
	});
}

describe('StepMap', () => {
	const line = new StepMap({ a: ['b', 'd'], b: ['c', 'd'], c: ['d'], d: [], e: ['a'] });

	it('gives every step, what a state reaches, and the fewest steps between two', () => {
		expect(line.pairs()).toEqual(['a>b', 'a>d', 'b>c', 'b>d', 'c>d', 'e>a']);
		expect(line.reach('b').sort()).toEqual(['c', 'd']);
		expect(line.distance('a', 'a')).toBe(0);
		expect(line.distance('a', 'c')).toBe(2);
		expect(line.distance('e', 'd')).toBe(2);
		expect(line.distance('d', 'a')).toBe(-1);
	});

	it('ends over steps that go round: a state on the way round, and one out of reach', () => {
		const round = { on: ['off'], off: ['on', 'gone'], gone: [], never: [] };
		expect(new StepMap(read_at_most(50, round)).reach('on').sort()).toEqual(['gone', 'off', 'on']);
		expect(new StepMap(read_at_most(50, round)).distance('on', 'gone')).toBe(2);
		expect(new StepMap(read_at_most(50, round)).distance('on', 'never')).toBe(-1);
	});
});

describe('MovesMade.folded', () => {
	const KEYS = [1, 2, 3, 4];
	const move = (at: number, ...keys: number[]): Move => ({ all: false, keys, at });

	it('counts each key whose last move the floor passed', () => {
		expect(MovesMade.folded([move(1, 1, 2), move(2, 3, 4)], KEYS, 0, 1)).toBe(2);
		expect(MovesMade.folded([move(1, 1), move(2, 2), move(3, 3)], KEYS, 0, 1)).toBe(1);
	});

	it('does not count a key the same bump moves again', () => {
		expect(MovesMade.folded([move(1, 1, 2), move(2, 1, 3)], KEYS, 0, 1)).toBe(1);
	});
});

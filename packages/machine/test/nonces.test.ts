import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MachineError, nonces, type Take } from '../src/index.ts';

describe('nonces', () => {
	it('a key is taken once while it is live, and again once its time is up', () => {
		const seen = nonces({ max: 10 });
		expect(seen.take('a', 100, 0)).toBe('taken');
		expect(seen.take('a', 100, 50)).toBe('seen');
		expect(seen.take('a', 100, 99)).toBe('seen');
		expect(seen.take('a', 300, 100)).toBe('taken');
		expect(seen.size).toBe(1);
	});

	it('a key already past its time is taken and not kept', () => {
		const seen = nonces({ max: 1 });
		expect(seen.take('old', 10, 10)).toBe('taken');
		expect(seen.size).toBe(0);
		expect(seen.take('new', 20, 10)).toBe('taken');
	});

	it('a full memory refuses a new key and forgets no live one; the first to expire makes room', () => {
		const seen = nonces({ max: 3 });
		expect(seen.take('late', 300, 0)).toBe('taken');
		expect(seen.take('early', 100, 0)).toBe('taken');
		expect(seen.take('mid', 200, 0)).toBe('taken');
		expect(seen.take('d', 400, 0)).toBe('full');
		expect(seen.take('d', 400, 99)).toBe('full');
		for (const k of ['late', 'early', 'mid']) expect(seen.take(k, 1_000, 99)).toBe('seen');
		expect(seen.take('d', 400, 100)).toBe('taken');
		expect(seen.take('early', 500, 100)).toBe('full');
		expect(seen.take('late', 500, 150)).toBe('seen');
	});

	it('a max that is not a whole number of 1 or more is refused with a code', () => {
		for (const max of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
			expect(() => nonces({ max })).toThrow(MachineError);
	});

	it('it answers every take as a memory that walks every key would', () => {
		const step = fc.record({
			key: fc.integer({ min: 0, max: 12 }).map(String),
			life: fc.integer({ min: -5, max: 40 }),
			tick: fc.integer({ min: -10, max: 15 })
		});
		fc.assert(
			fc.property(
				fc.integer({ min: 1, max: 6 }),
				fc.array(step, { maxLength: 120 }),
				(max, steps) => {
					const seen = nonces({ max });
					const model = new Map<string, number>();
					let now = 0;
					for (const s of steps) {
						now += s.tick;
						const until = now + s.life;
						for (const [k, u] of model) if (u <= now) model.delete(k);
						let want: Take;
						if (model.has(s.key)) want = 'seen';
						else if (!(until > now)) want = 'taken';
						else if (model.size >= max) want = 'full';
						else {
							model.set(s.key, until);
							want = 'taken';
						}
						expect(seen.take(s.key, until, now)).toBe(want);
						expect(seen.size).toBe(model.size);
					}
				}
			),
			{ numRuns: 500 }
		);
	});
});

// `backoffAfter` draws a random number only when the policy has jitter to spread: a policy with
// none waits the same every time and takes nothing from the random source, so a model checker
// that fixes the source sees no draw it did not ask for.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backoffAfter, policy } from '../src/index.ts';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('backoffAfter and the random source', () => {
	it('a policy with no jitter draws no random number, whatever the try', () => {
		const random = vi.spyOn(Math, 'random');
		const still = policy({ attempts: 5, backoff: [30_000], jitter: 0, deadline: Infinity });
		for (let n = 0; n <= 6; n++) expect(backoffAfter(still, n)).toBe(30_000);
		const doubling = policy({ attempts: 5, backoff: 100, jitter: 0, deadline: Infinity });
		expect(backoffAfter(doubling, 3)).toBe(400);
		expect(random).not.toHaveBeenCalled();
	});

	it('a policy with jitter draws once per wait and cuts the wait by the draw', () => {
		const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0.5);
		const spread = policy({ attempts: 5, backoff: [1000], jitter: 0.5, deadline: Infinity });
		expect(backoffAfter(spread, 1)).toBe(750);
		expect(random).toHaveBeenCalledTimes(1);
	});

	it('a given random number is used as it is, with or without jitter', () => {
		const random = vi.spyOn(Math, 'random');
		const spread = policy({ attempts: 5, backoff: [1000], jitter: 0.5, deadline: Infinity });
		const still = policy({ attempts: 5, backoff: [1000], jitter: 0, deadline: Infinity });
		expect(backoffAfter(spread, 1, 1)).toBe(500);
		expect(backoffAfter(spread, 1, 0)).toBe(1000);
		expect(backoffAfter(still, 1, 1)).toBe(1000);
		expect(random).not.toHaveBeenCalled();
	});
});

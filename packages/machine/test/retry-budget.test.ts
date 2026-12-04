// A retry budget (policy.ts `retryBudget`): the numbers live in the policy, the count in the one
// budget the senders share.
import { describe, expect, it } from 'vitest';
import { policy, retryBudget } from '../src/index.ts';

const spend = (b: { retry(): boolean }) => {
	let n = 0;
	while (b.retry()) n++;
	return n;
};

describe('retryBudget', () => {
	it('lets the senders retry at most the larger of its floor and its share of their first tries', () => {
		const p = policy({ budget: { share: 0.2, floor: 2 } });
		const ten = retryBudget(p);
		for (let i = 0; i < 10; i++) ten.tried();
		expect(spend(ten)).toBe(2);
		const thirty = retryBudget(p);
		for (let i = 0; i < 30; i++) thirty.tried();
		expect(spend(thirty)).toBe(6);
	});

	it('keeps its floor for a sender failing alone, before any first try is counted', () => {
		const b = retryBudget(policy({ budget: { share: 0.2, floor: 2 } }));
		expect(spend(b)).toBe(2);
	});

	it('grows again as first tries go out after it was spent', () => {
		const b = retryBudget(policy({ budget: { share: 0.5, floor: 0 } }));
		b.tried();
		expect(b.retry()).toBe(false);
		b.tried();
		expect(b.retry()).toBe(true);
		expect(b.retry()).toBe(false);
	});

	it('never refuses under a policy with no budget', () => {
		const b = retryBudget(policy());
		for (let i = 0; i < 100; i++) expect(b.retry()).toBe(true);
	});

	it('is one count per budget: two owners of one policy never share theirs', () => {
		const p = policy({ budget: { share: 0, floor: 1 } });
		const a = retryBudget(p);
		const b = retryBudget(p);
		expect(a.retry()).toBe(true);
		expect(b.retry()).toBe(true);
		expect(a.retry()).toBe(false);
	});

	it('leaves the policy plain and frozen', () => {
		const p = policy({ budget: { share: 0.2, floor: 2 } });
		expect(Object.isFrozen(p.budget)).toBe(true);
		retryBudget(p).tried();
		expect(p.budget).toEqual({ share: 0.2, floor: 2 });
		expect('budget' in policy()).toBe(false);
	});

	it('refuses numbers it cannot mean, where they are written', () => {
		expect(() => policy({ budget: { share: 1.5, floor: 2 } })).toThrow(/machine_bad_option/);
		expect(() => policy({ budget: { share: 0.2, floor: -1 } })).toThrow(/machine_bad_option/);
		expect(() => policy({ budget: { share: 0.2, floor: 0.5 } })).toThrow(/machine_bad_option/);
	});
});

// A retry budget (policy.ts `retryBudget`): the numbers live in the policy, the count in the one
// budget the senders share.
import { describe, expect, it, vi } from 'vitest';
import { clock, policy, retryBudget } from '../src/index.ts';

const spend = (b: { retry(): unknown }) => {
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
		expect(b.retry()).toBeTruthy();
		expect(b.retry()).toBe(false);
	});

	it('does not count a retry that got its answer, so a peer that came back keeps the budget', () => {
		const b = retryBudget(policy({ budget: { share: 0, floor: 2 } }));
		const first = b.retry();
		expect(first).toBeTruthy();
		if (first) b.answered(first);
		expect(b.retry()).toBeTruthy();
		expect(b.retry()).toBeTruthy();
		expect(b.retry()).toBe(false);
	});

	it('gives back a retry once, however often its answer is told', () => {
		const b = retryBudget(policy({ budget: { share: 0, floor: 2 } }));
		const first = b.retry();
		const second = b.retry();
		if (!first || !second) throw new Error('the floor lets two go');
		b.answered(first);
		b.answered(first);
		expect(b.retry()).toBeTruthy();
		expect(b.retry(), 'the second retry is still spent').toBe(false);
	});

	it('forgets the tries older than its window, so a later failure gets its retries again', () => {
		let now = 1_000;
		vi.spyOn(clock, 'mono').mockImplementation(() => now);
		const b = retryBudget(policy({ budget: { share: 0.2, floor: 1, window: 60_000 } }));
		for (let i = 0; i < 10; i++) b.tried();
		expect(spend(b)).toBe(2);
		now += 30_000;
		b.tried();
		expect(b.retry(), 'the outage still counts half a minute on').toBe(false);
		now += 30_001;
		expect(b.retry(), 'a minute on, the outage aged out').toBeTruthy();
		expect(b.retry()).toBe(false);
		vi.restoreAllMocks();
	});

	it('never refuses under a policy with no budget', () => {
		const b = retryBudget(policy());
		for (let i = 0; i < 100; i++) expect(b.retry()).toBeTruthy();
	});

	it('is one count per budget: two owners of one policy never share theirs', () => {
		const p = policy({ budget: { share: 0, floor: 1 } });
		const a = retryBudget(p);
		const b = retryBudget(p);
		expect(a.retry()).toBeTruthy();
		expect(b.retry()).toBeTruthy();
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
		expect(() => policy({ budget: { share: 0.2, floor: 2, window: 0 } })).toThrow(
			/machine_bad_option/
		);
	});
});

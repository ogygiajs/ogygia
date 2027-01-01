import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ddmin, regression_test, type Check } from '../src/shrink.ts';

/** A check that fails while every one of `needed` is in the list. */
const needs =
	(...needed: number[]) =>
	async (candidates: ReadonlyArray<readonly number[]>) =>
		candidates.map((c) => needed.every((n) => c.includes(n)));

/** A check that fails while some group of `groups` is whole in the list (monotone: more never helps less). */
const fails_with_a_group =
	(groups: number[][]): Check<number> =>
	async (candidates) =>
		candidates.map((c) => groups.some((g) => g.every((n) => c.includes(n))));

/** The runs a check was asked for, in order, as the lists it saw. */
function watched(check: Check<number>): { check: Check<number>; asked: number[][] } {
	const asked: number[][] = [];
	return {
		asked,
		check: async (candidates) => {
			asked.push(...candidates.map((c) => [...c]));
			return check(candidates);
		}
	};
}

describe('shrinking a failing run', () => {
	it('takes no one-by-one pass after ddmin: the runs saved are one per action it keeps', async () => {
		const items = Array.from({ length: 30 }, (_, i) => i);
		for (const needed of [[7], [3, 21, 29], [0], [29], [1, 2], [], [0, 5, 6, 7, 8, 9, 29]]) {
			const seen = watched(needs(...needed));
			const res = await ddmin(items, seen.check);
			const before = await ddmin_with_final_pass(items, needs(...needed));
			const kept = res.items.length;
			expect(res.items, `needing ${needed.join()}`).toEqual(before.items);
			expect(res.runs, `needing ${needed.join()}`).toBe(seen.asked.length);
			expect(before.runs - res.runs, `needing ${needed.join()}`).toBe(kept > 1 ? kept : 0);
		}
	});

	it('takes the 11 runs ddmin alone needs (10 splitting, 1 for no action at all), no more (30 actions, one needed)', async () => {
		const seen = watched(needs(7));
		const res = await ddmin(
			Array.from({ length: 30 }, (_, i) => i),
			seen.check
		);
		expect(res.items).toEqual([7]);
		expect(seen.asked.length).toBe(res.runs);
		expect(res.runs).toBe(11);
	});

	it('counts the run that tries no action at all, and only when it makes it', async () => {
		const one = watched(needs(1));
		expect(await ddmin([1], one.check)).toEqual({ items: [1], runs: 1 });
		expect(one.asked).toEqual([[]]);
		const none = watched(needs());
		expect(await ddmin([1], none.check)).toEqual({ items: [], runs: 1 });
		const two = watched(needs(1, 2));
		expect((await ddmin([1, 2], two.check)).runs).toBe(two.asked.length);
		expect(two.asked.some((c) => c.length === 0)).toBe(false);
	});

	it('is 1-minimal over many seeded monotone checks, as before, in fewer runs', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 40 }),
				fc.array(fc.array(fc.nat(), { maxLength: 5 }), { minLength: 1, maxLength: 3 }),
				async (length, raw) => {
					const items = Array.from({ length }, (_, i) => i);
					const groups = raw.map((g) => g.map((n) => n % length));
					const seen = watched(fails_with_a_group(groups));
					const res = await ddmin(items, seen.check);
					const before = await ddmin_with_final_pass(items, fails_with_a_group(groups));
					expect(res.items).toEqual(before.items);
					expect(res.runs).toBeLessThanOrEqual(before.runs);
					const check = fails_with_a_group(groups);
					expect(await check([res.items])).toEqual([true]);
					const smaller = res.items.map((_, i) => res.items.filter((_, k) => k !== i));
					expect(await check(smaller)).toEqual(smaller.map(() => false));
				}
			),
			{ seed: 20260612, numRuns: 2000 }
		);
	});

	it('keeps only the actions the failure needs, in their order', async () => {
		const items = Array.from({ length: 30 }, (_, i) => i);
		expect((await ddmin(items, needs(7))).items).toEqual([7]);
		expect((await ddmin(items, needs(3, 21, 29))).items).toEqual([3, 21, 29]);
	});

	it('keeps a list that needs all of itself', async () => {
		expect((await ddmin([1, 2], needs(1, 2))).items).toEqual([1, 2]);
	});

	it('writes a regression test that runs the plan and expects the finding gone', () => {
		const src = regression_test({
			name: 'stuck-abc123',
			app: 'apps/sim-gen',
			gen: 22,
			seed: 5,
			plan: { actions: [{ kind: 'reload', tab: 0 }] },
			oracle: 'stuck',
			signature: 'abc123',
			detail: 'at rest: https://app.test/p1: still hole#1 fetching',
			actions: ['tab 0: reload']
		});
		expect(src).toContain('const SEED = 5;');
		expect(src).toContain('const GEN: number | null = 22;');
		expect(src).toContain('//   1. tab 0: reload');
		expect(src).toContain('signature(b) === "abc123"');
	});

	it("types the plan it writes, so the package's type check passes with it (gen 61)", () => {
		const src = regression_test({
			name: 'leak-abc123',
			app: 'apps/sim-gen',
			gen: 61,
			seed: 36,
			plan: { actions: [{ kind: 'open', path: '/p0' }] },
			oracle: 'leak',
			signature: 'abc123',
			detail: 'after tab 1: back',
			actions: ['new tab at /p0']
		});
		expect(src).toContain("import type { Plan } from '../../src/cli.ts';");
		expect(src).toContain('const PLAN: Plan = {');
	});

	it("builds its paths with template literals, so the repo's lint passes with it (gen 8, seed 24)", () => {
		const src = regression_test({
			name: 'stuck-abc123',
			app: 'apps/sim-gen',
			gen: 8,
			seed: 24,
			plan: { actions: [{ kind: 'reload', tab: 0 }] },
			oracle: 'stuck',
			signature: 'abc123',
			detail: 'at rest',
			actions: ['tab 0: reload']
		});
		expect(src).not.toMatch(/APP \+|\+ '\//);
		expect(src).toContain('existsSync(`${APP}${b}/server/index.js`)');
	});
});

/** What ddmin took before: the same, then each action tried once more without it. */
async function ddmin_with_final_pass(
	items: readonly number[],
	check: Check<number>
): Promise<{ items: number[]; runs: number }> {
	let now = [...items];
	let n = 2;
	let runs = 0;
	while (now.length >= 2) {
		const size = Math.ceil(now.length / n);
		const parts = Array.from({ length: Math.ceil(now.length / size) }, (_, i) =>
			now.slice(i * size, (i + 1) * size)
		);
		const without = parts.map((_, i) => parts.filter((_, k) => k !== i).flat());
		const fails = await check(without);
		runs += without.length;
		const first = fails.indexOf(true);
		if (first !== -1) {
			now = without[first];
			n = Math.max(n - 1, 2);
			continue;
		}
		if (n >= now.length) break;
		n = Math.min(now.length, n * 2);
	}
	for (let i = now.length - 1; i >= 0 && now.length > 1; i--) {
		const without = now.filter((_, k) => k !== i);
		runs++;
		if ((await check([without]))[0]) now = without;
	}
	if (now.length === 1) {
		runs++;
		if ((await check([[]]))[0]) now = [];
	}
	return { items: now, runs };
}

/**
 * The designs Registry and KeyedRegistry walked from where each planted bug forks, at that bug's
 * sizes: too long for every pull request, so it runs in the `formal-rig` job (e2e.yml), and
 * `packages/machine/vitest.config.ts` leaves it out of every other run.
 */
import { expect, it } from 'vitest';
import { rig_clean_plans, walks, type Plan } from './formal-registry-rig.ts';

for (const name of ['Registry', 'KeyedRegistry'])
	it(`the code takes every step of the design ${name} at each planted bug's sizes, from where the bugs fork`, async () => {
		const plans = rig_clean_plans(name) as unknown as Plan[];
		expect(plans.length).toBeGreaterThan(0);
		const differed: string[] = [];
		for (const plan of plans) differed.push(...(await walks(name, plan, true)));
		expect(differed).toEqual([]);
	}, 600_000);

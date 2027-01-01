import { afterAll, expect, it } from 'vitest';
import {
	close,
	NAME,
	rig_bug_plan,
	rig_clean_plans,
	rig_plan,
	told,
	walks,
	type Plan
} from './formal-signed-hop-rig.ts';

afterAll(close);

it('the real signing, check, replay memory and peer request take every step of the design SignedHop at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 120_000);

it("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = rig_clean_plans(NAME) as unknown as Plan[];
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 120_000);

it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told()) {
		const plan = rig_bug_plan(NAME, bug) as unknown as Plan;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 120_000);

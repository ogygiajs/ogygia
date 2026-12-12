import { expect, it } from 'vitest';
import {
	NAME,
	rig_bug_plan,
	rig_clean_plans,
	rig_plan,
	told,
	walks,
	type Plan
} from './formal-mailbox-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it('the real mailbox takes every step of the design Mailbox at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Sized;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

it("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = rig_clean_plans(NAME) as unknown as Sized[];
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 600_000);

it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told(NAME)) {
		const plan = rig_bug_plan(NAME, bug) as unknown as Sized;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 600_000);

import { expect, it, vi } from 'vitest';
import { NAME, rig_clean_plans, walks, type Plan } from './formal-stored-page-rig.ts';

vi.mock('$app/env', () => ({ building: false, dev: false, version: 'test' }));

it("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = rig_clean_plans(NAME) as unknown as Plan[];
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 1_200_000);

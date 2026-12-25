import { expect, it } from 'vitest';
import { NAME, rig_plan, walks, type Plan } from './formal-verdict-rig.ts';

it('the real answer path takes every step of the design Verdict at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

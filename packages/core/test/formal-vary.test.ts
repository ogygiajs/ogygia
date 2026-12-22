import { expect, it } from 'vitest';
import { NAME, rig_plan, walks, type Plan } from './formal-vary-rig.ts';

it('the real registry and read set take every step of the design Vary at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

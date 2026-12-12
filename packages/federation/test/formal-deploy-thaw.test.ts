import { expect, it } from 'vitest';
import { NAME, rig_plan, walks } from './formal-deploy-thaw-rig.ts';

it('the real deploy check, its machine and its broadcast take every step of the design DeployThaw at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

import { expect, it } from 'vitest';
import { rig_plan, walks, type Plan } from './formal-registry-rig.ts';

for (const name of ['Registry', 'KeyedRegistry'])
	it(`a real registry takes every step of the design ${name} at the rig’s sizes, compared with the design after each`, async () => {
		const plan = rig_plan(name) as unknown as Plan;
		expect(plan.walks.length).toBeGreaterThan(0);
		expect(await walks(name, plan, true)).toEqual([]);
	}, 600_000);

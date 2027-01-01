import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_plan,
	rig_setup,
	rig_teardown,
	walks,
	type Plan
} from './formal-tag-index-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it('the page store’s write and its clears by source over core’s vary store and the backends’ tag indexes take every step of the design TagIndex at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

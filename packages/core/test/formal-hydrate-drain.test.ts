import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_plan,
	rig_setup,
	rig_teardown,
	walks,
	type Plan
} from './formal-hydrate-drain-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why its walks take 3.4 s alone, as long as PageRetry's, which timed out at 30 s on a loaded CI runner running the whole suite (#3247) (test: test/formal-hydrate-drain.test.ts › the real hydrate turn queue takes every step of the design HydrateDrain at the rig’s sizes, compared with the design after each)
it('the real hydrate turn queue takes every step of the design HydrateDrain at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 120_000);

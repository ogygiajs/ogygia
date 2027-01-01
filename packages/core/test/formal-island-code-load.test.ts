import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_plan,
	rig_setup,
	rig_teardown,
	walks,
	type Plan
} from './formal-island-code-load-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why its 60299 walks (829922 steps, #3180 grew them fivefold) take one to three minutes alone with the plan drawn, and over ten on a loaded CI runner, past the default test timeout (test: test/formal-island-code-load.test.ts › the real loading of an island’s code takes every step of the design IslandCodeLoad at the rig’s sizes, compared with the design after each)
it('the real loading of an island’s code takes every step of the design IslandCodeLoad at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 1_800_000);

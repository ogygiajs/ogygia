import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_plan,
	rig_setup,
	rig_teardown,
	walks,
	type Plan
} from './formal-page-retry-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why its 11974 walks (152642 steps) take 3.7 s alone and the test timed out at 30 s on a loaded CI runner running the whole suite (#3247) (test: test/formal-page-retry.test.ts › the real retries of a page take every step of the design PageRetry at the rig’s sizes, compared with the design after each)
it('the real retries of a page take every step of the design PageRetry at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 120_000);

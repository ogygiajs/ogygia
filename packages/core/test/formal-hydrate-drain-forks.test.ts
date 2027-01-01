import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_clean_plans,
	rig_setup,
	rig_teardown,
	walks,
	type Plan
} from './formal-hydrate-drain-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why it takes 1.7 s alone, but the island code load forks took 1222 s on a loaded CI runner against 88 s alone (#3247), and the other rigs of the job have this limit (test: test/formal-hydrate-drain-forks.test.ts › the code takes every step of the design at each planted bug's sizes, from where the bugs fork)
it("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = rig_clean_plans(NAME) as unknown as Plan[];
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 1_200_000);

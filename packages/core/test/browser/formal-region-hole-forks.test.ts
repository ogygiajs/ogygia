import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { told_here } from './formal-rig-plans.ts';
import { NAME, rig_setup, rig_teardown, walks } from './formal-region-hole-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why its 29124 walks from where each planted bug forks are as many as the design's own, minutes on a loaded runner (test: test/browser/formal-region-hole-forks.test.ts › the hole takes every step of the design RegionHole at each planted bug's sizes, from where the bugs fork)
test("the hole takes every step of the design RegionHole at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = await commands.formal_rig_clean(NAME, await told_here(NAME));
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 1_800_000);

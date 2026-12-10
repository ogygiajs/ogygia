import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { NAME, rig_setup, rig_teardown, told_here, walks } from './formal-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

test("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = await commands.formal_rig_clean(NAME, await told_here());
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 2_400_000);

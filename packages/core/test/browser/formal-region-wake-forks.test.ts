// THE REGION WAKE RIG, FROM WHERE THE BUGS FORK (internal/notes/FORMAL.md): the design without its
// planted bugs, at each bug's sizes, walked through every step it takes from each state where a bug
// adds one, so a bug the code has is seen at those sizes too. About 11200 walks: too many for every
// PR, so they run in Chromium in their own job (e2e.yml `formal-rig`, in parts: each part walks
// from where its share of the planted bugs fork): nightly, and when the runtime, the formal area or
// a rig changes. Only with OGYGIA_FORMAL_RIG=1 (vitest.config.ts leaves it out of every other run).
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

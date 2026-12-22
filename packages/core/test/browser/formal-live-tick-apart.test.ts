import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { told_here } from './formal-rig-plans.ts';
import { NAME, rig_setup, rig_teardown, walks } from './formal-live-tick-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why each planted bug's walk waits for the code to show the step it differs at, up to five seconds, or a minute at a put-back, an island or its code landing (the island's entry may have to arrive first), and drawing each plan takes seconds more, minutes on a loaded runner (test: test/browser/formal-live-tick-apart.test.ts › each planted bug of LiveTick not in today, walked along, the live region is told apart from)
test('each planted bug of LiveTick not in today, walked along, the live region is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of await told_here(NAME)) {
		const plan = await commands.formal_rig(NAME, bug);
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 1_800_000);

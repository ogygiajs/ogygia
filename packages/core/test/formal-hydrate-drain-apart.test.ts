import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_bug_plan,
	rig_setup,
	rig_teardown,
	told,
	walks,
	type Plan
} from './formal-hydrate-drain-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why it takes 0.7 s alone, but the island code load forks took 1222 s on a loaded CI runner against 88 s alone (#3247), and the other rigs of the job have this limit (test: test/formal-hydrate-drain-apart.test.ts › each planted bug not in today, walked along, the code is told apart from)
it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told()) {
		const plan = rig_bug_plan(NAME, bug) as unknown as Plan;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 1_200_000);

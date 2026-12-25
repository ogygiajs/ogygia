import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_bug_plan,
	rig_setup,
	rig_teardown,
	told,
	walks,
	type Plan
} from './formal-stored-assignment-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told()) {
		const plan = rig_bug_plan(NAME, bug) as unknown as Plan;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 1_200_000);

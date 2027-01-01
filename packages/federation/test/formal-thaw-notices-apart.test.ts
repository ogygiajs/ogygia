/**
 * The real thaw notices told apart from each planted bug of the design ThawNotices, walked along:
 * each bug's plan is drawn from its own model run, so it runs in the `formal-rig` job (e2e.yml),
 * and `packages/federation/vitest.config.ts` leaves it out of every other run.
 */
import { expect, it } from 'vitest';
import { NAME, rig_bug_plan, told, walks } from './formal-thaw-notices-rig.ts';

it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told(NAME)) {
		const plan = rig_bug_plan(NAME, bug);
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 600_000);

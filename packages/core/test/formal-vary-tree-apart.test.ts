/**
 * The code walked along the design with each planted bug, and told apart from it: drawing each
 * bug's graph is most of the time, so the `formal-rig` job (e2e.yml) runs it in parts, each every
 * `n`th planted bug (`OGYGIA_FORMAL_RIG_SHARD`, `<i>/<n>`; one run takes them all).
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_bug_plan,
	rig_setup,
	rig_teardown,
	told_in_part,
	walks,
	type Plan
} from './formal-vary-tree-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

const BUGS = told_in_part(NAME, process.env.OGYGIA_FORMAL_RIG_SHARD ?? '1/1');

it.runIf(BUGS.length > 0)(
	'each planted bug not in today, walked along, the code is told apart from',
	async () => {
		const missed: string[] = [];
		for (const bug of BUGS) {
			const plan = rig_bug_plan(NAME, bug) as unknown as Plan;
			if ((await walks(plan, true)).length === 0) missed.push(bug);
		}
		expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
	},
	1_800_000
);

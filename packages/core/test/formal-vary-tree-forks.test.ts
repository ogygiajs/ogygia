/**
 * The design VaryTree walked from where each planted bug forks, at that bug's sizes: too long for
 * one run, so the `formal-rig` job (e2e.yml) walks it in parts, each the forks of every `n`th
 * planted bug (`OGYGIA_FORMAL_RIG_SHARD`, `<i>/<n>`; one run walks them all): most of a part's time
 * is drawing its bugs' graphs.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_clean_plans,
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
	"the code takes every step of the design at each planted bug's sizes, from where the bugs fork",
	async () => {
		const plans = rig_clean_plans(NAME, BUGS) as unknown as Plan[];
		expect(plans.length).toBeGreaterThan(0);
		const differed: string[] = [];
		for (const plan of plans) differed.push(...(await walks(plan, true)));
		expect(differed).toEqual([]);
	},
	1_800_000
);

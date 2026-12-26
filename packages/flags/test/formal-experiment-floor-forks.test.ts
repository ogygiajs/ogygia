/**
 * The design ExperimentFloor walked from where each planted bug forks, at that bug's sizes: too long
 * for one run, so e2e.yml's `formal-vary-tree-rig` job walks it in its four parts, each the forks
 * of every `n`th planted bug (`OGYGIA_FORMAL_RIG_SHARD`, `<i>/<n>`; one run walks them all). Each
 * bug is its own test with its own budget; together they walk every fork the bugs of the part add.
 * Drawing a bug's graph is most of its time, so each plan is kept on disk (`plan_for`) and a run over an
 * unchanged formal area draws none.
 */
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	plan_for,
	rig_setup,
	rig_teardown,
	told_in_part,
	walks,
	type Plan
} from './formal-experiment-floor-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

const BUGS = told_in_part(NAME, process.env.OGYGIA_FORMAL_RIG_SHARD ?? '1/1');

for (const bug of BUGS)
	it(`the code takes every step of the design from where ${bug} forks, at its sizes`, async () => {
		const plans = plan_for({ name: NAME, clean: [bug] }) as unknown as Plan[];
		expect(plans.length).toBeGreaterThan(0);
		const differed: string[] = [];
		for (const plan of plans) differed.push(...(await walks(plan, true)));
		expect(differed).toEqual([]);
	}, 600_000);

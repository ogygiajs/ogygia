/**
 * The design IslandCodeLoad walked from where each planted bug forks, at that bug's sizes: too long
 * for one test or one part, so the `formal-rig` job (e2e.yml) walks it in four parts, each the forks
 * of every fourth planted bug (`OGYGIA_FORMAL_RIG_SHARD`, `<i>/<n>`; one run walks them all). Each
 * bug is its own test with its own budget; together they walk every fork the bugs add. Deriving a
 * bug's forks (drawing its graph) is nearly all of its time, so each part derives only its own.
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
} from './formal-island-code-load-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

const BUGS = told_in_part(NAME, process.env.OGYGIA_FORMAL_RIG_SHARD ?? '1/1');

for (const bug of BUGS)
	// @why drawing one planted bug's graph and the forks it adds takes 1 to 23 s alone (87 s for all nine, 23 s the slowest) and the nine took over 1222 s together on a loaded CI runner (#3247), past the default test timeout (test: test/formal-island-code-load-forks.test.ts › the code takes every step of the design from where jumps_unasked forks, at its sizes)
	it(`the code takes every step of the design from where ${bug} forks, at its sizes`, async () => {
		const plans = rig_clean_plans(NAME, [bug]) as unknown as Plan[];
		expect(plans.length).toBeGreaterThan(0);
		const differed: string[] = [];
		for (const plan of plans) differed.push(...(await walks(plan, true)));
		expect(differed).toEqual([]);
	}, 600_000);

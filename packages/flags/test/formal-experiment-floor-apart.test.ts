/**
 * The code walked along the design with each planted bug, and told apart from it: drawing each
 * bug's graph is most of the time, so e2e.yml's `formal-vary-tree-rig` job runs it in its four
 * parts, each every `n`th planted bug (`OGYGIA_FORMAL_RIG_SHARD`, `<i>/<n>`; one run takes them
 * all). Each bug is its own test with its own budget, and its plan is kept on disk (`plan_for`): a run over an
 * unchanged formal area draws no graph.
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
	it(`with ${bug} planted, the code walked along the design is told apart from it`, async () => {
		const plan = plan_for({ name: NAME, bug }) as unknown as Plan;
		expect(
			(await walks(plan, true)).length,
			'the code walked along the planted bug without differing'
		).toBeGreaterThan(0);
	}, 600_000);

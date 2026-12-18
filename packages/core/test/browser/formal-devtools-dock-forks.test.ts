import { afterAll, beforeAll, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import { FIRST_SHARD, told_here } from './formal-rig-plans.ts';
import { NAME, rig_setup, rig_teardown, walks } from './formal-devtools-dock-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it.runIf(FIRST_SHARD)(
	'the real dock takes every step of the design DevtoolsDock at the rig’s sizes, compared with the design after each',
	async () => {
		const plan = await commands.formal_rig(NAME);
		expect(plan.walks.length).toBeGreaterThan(0);
		expect(await walks(plan, true)).toEqual([]);
	},
	600_000
);

it("the dock takes every step of the design DevtoolsDock at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = await commands.formal_rig_clean(NAME, await told_here(NAME));
	const differed: string[] = [];
	for (const plan of plans) {
		differed.push(...(await walks(plan, true)));
		if (differed.length > 0) break;
	}
	expect(differed).toEqual([]);
}, 2_400_000);

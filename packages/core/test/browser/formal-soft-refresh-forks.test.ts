import { afterAll, beforeAll, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_history_unthrottled } from './_browsers.ts';
import { FIRST_SHARD, told_here } from './formal-rig-plans.ts';
import { NAME, rig_setup, rig_teardown, walks } from './formal-soft-refresh-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it_with_history_unthrottled.runIf(FIRST_SHARD)(
	'the real soft refresh takes every step of the design SoftRefresh at the rig’s sizes, compared with the design after each, with the bugs today names planted',
	async () => {
		const plan = await commands.formal_rig(NAME);
		expect(plan.walks.length).toBeGreaterThan(0);
		expect(await walks(plan, true)).toEqual([]);
	},
	600_000
);

it_with_history_unthrottled(
	"the soft refresh takes every step of the design SoftRefresh at each planted bug's sizes, from where the bugs fork",
	async () => {
		const plans = await commands.formal_rig_clean(NAME, await told_here(NAME));
		const differed: string[] = [];
		for (const plan of plans) {
			differed.push(...(await walks(plan, true)));
			if (differed.length > 0) break;
		}
		expect(differed).toEqual([]);
	},
	2_400_000
);

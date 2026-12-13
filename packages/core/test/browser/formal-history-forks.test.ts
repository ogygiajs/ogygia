import { afterAll, beforeAll, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_history_unthrottled } from './_browsers.ts';
import { told_here } from './formal-rig-plans.ts';
import { NAME, rig_setup, rig_teardown, walks } from './formal-history-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it_with_history_unthrottled(
	"the router takes every step of the design History at each planted bug's sizes, from where the bugs fork",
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

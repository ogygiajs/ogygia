import { afterAll, beforeAll, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_history_unthrottled } from './_browsers.ts';
import { told_here } from './formal-rig-plans.ts';
import { NAME, rig_setup, rig_teardown, walks } from './formal-form-continuity-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it_with_history_unthrottled(
	'each planted bug of FormContinuity not in today, walked along, form continuity is told apart from',
	async () => {
		const told = await told_here(NAME);
		const missed: string[] = [];
		for (const bug of told) {
			const plan = await commands.formal_rig(NAME, bug);
			if ((await walks(plan, true)).length === 0) missed.push(bug);
		}
		expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
	},
	600_000
);

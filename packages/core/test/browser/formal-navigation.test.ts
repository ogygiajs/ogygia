import { afterAll, beforeAll, expect, it } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_history_unthrottled } from './_browsers.ts';
import { told_here } from './formal-rig-plans.ts';
import { NAME, rig_setup, rig_teardown, walks } from './formal-navigation-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it_with_history_unthrottled(
	'the real router takes every step of the design Navigation at the rig’s sizes, compared with the design after each, with the bugs today names planted',
	async () => {
		const plan = await commands.formal_rig(NAME);
		expect(plan.walks.length).toBeGreaterThan(0);
		expect(await walks(plan, true)).toEqual([]);
	},
	600_000
);

it('each planted bug not in today, walked along, the router is told apart from', async () => {
	const told = await told_here(NAME);
	const missed: string[] = [];
	for (const bug of told) {
		const plan = await commands.formal_rig(NAME, bug);
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 600_000);

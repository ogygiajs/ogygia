import { afterAll, beforeAll, expect } from 'vitest';
import { commands } from 'vitest/browser';
import { it_with_history_unthrottled } from './_browsers.ts';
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

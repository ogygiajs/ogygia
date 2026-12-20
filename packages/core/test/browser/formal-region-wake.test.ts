import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { hold_turns, schedule_idle } from '../../src/runtime/schedule.ts';
import { NAME, rig_setup, rig_teardown, rules, tick, walks } from './formal-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

test('the real runtime takes every step of the design RegionWake at the rig’s sizes, compared with the design after each, with the bugs today names planted', async () => {
	const plan = await commands.formal_rig(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
	document.body.replaceChildren();
	await tick();
	hold_turns(false);
	await tick();
	expect(schedule_idle(), 'the drain, let go, has no turn left to give').toBe(true);
	hold_turns(true);
	expect(rules()).toEqual([]);
}, 1_200_000);

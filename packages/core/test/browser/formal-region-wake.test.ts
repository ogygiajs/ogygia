// THE REGION WAKE RIG (internal/notes/FORMAL.md): the real runtime driven one step of the design
// RegionWake at a time, along every step of its state graph at the rig's sizes, the code's state
// compared with the design's after each one; the design's planted bugs `today` names are the ones
// the code shows. Every PR, every engine. (The design walked from where each planted bug forks, at
// its sizes: formal-region-wake-forks.test.ts; the code told apart from each planted bug:
// formal-region-wake-apart.test.ts. Both run in the `formal-rig` job.)
import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { hold_turns, schedule_idle } from '../../src/runtime/schedule.ts';
import { NAME, rig_setup, rig_teardown, rules, tick, walks } from './formal-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

test('the code takes every step of the design, with the bugs today names planted', async () => {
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
}, 600_000);

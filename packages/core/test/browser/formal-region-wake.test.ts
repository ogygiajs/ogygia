// THE REGION WAKE RIG (internal/notes/FORMAL.md): the real runtime driven one step of the design
// RegionWake at a time, along every step of its state graph at the rig's sizes, the code's state
// compared with the design's after each one; the design's planted bugs `today` names are the ones
// the code shows. Then, at each planted bug's own sizes, the design without it, walked from each
// state the bug forks at, so a bug the code has is seen there too. (Telling the code apart from each
// planted bug, which checks the rig itself: formal-region-wake-apart.test.ts.)
import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { hold_turns, schedule_idle } from '../../src/runtime/schedule.ts';
import { NAME, rig_setup, rig_teardown, rules, tick, walks, type Plan } from './formal-rig.ts';

/** The second test's plans, drawn (in a worker) while the first one walks. */
let clean_plans: Promise<Plan[] | Error>;

beforeAll(() => {
	clean_plans = commands.formal_rig_clean(NAME).catch((e: unknown) => new Error(String(e)));
	rig_setup();
});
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

test("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = await clean_plans;
	if (plans instanceof Error) throw plans;
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 600_000);

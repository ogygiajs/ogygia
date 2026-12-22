import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { NAME, rig_setup, rig_teardown, walks } from './formal-live-tick-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why its walks take about 5 s an engine on a quiet runner, minutes on a loaded one, past the default test timeout (test: test/browser/formal-live-tick.test.ts › the real live region takes every step of the design LiveTick at the rig’s sizes, compared with the design after each)
test('the real live region takes every step of the design LiveTick at the rig’s sizes, compared with the design after each', async () => {
	const plan = await commands.formal_rig(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 1_800_000);

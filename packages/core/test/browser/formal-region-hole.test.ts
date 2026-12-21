import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { NAME, rig_setup, rig_teardown, walks } from './formal-region-hole-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

// @why its 28929 walks take up to two minutes an engine, and over twelve on a loaded runner, past the default test timeout (test: test/browser/formal-region-hole.test.ts › the real hole takes every step of the design RegionHole at the rig’s sizes, compared with the design after each)
test('the real hole takes every step of the design RegionHole at the rig’s sizes, compared with the design after each', async () => {
	const plan = await commands.formal_rig(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 1_800_000);

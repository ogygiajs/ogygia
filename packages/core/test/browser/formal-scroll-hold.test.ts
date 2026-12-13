import { afterAll, beforeAll, expect, it } from 'vitest';
import { commands } from 'vitest/browser';

import { NAME, rig_setup, rig_teardown, walks } from './formal-scroll-hold-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it('the real scroll hold takes every step of the design ScrollHold compared with the design after each, with the bugs today names planted', async () => {
	const plan = await commands.formal_rig(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

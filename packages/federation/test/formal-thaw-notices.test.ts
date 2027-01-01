import { expect, it } from 'vitest';
import { NAME, rig_plan, walks } from './formal-thaw-notices-rig.ts';

it('the real broadcast of thaw notices, over its outbox and a real receiver, takes every step of the design ThawNotices at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

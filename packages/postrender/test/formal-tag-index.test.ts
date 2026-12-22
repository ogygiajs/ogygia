import { expect, it, vi } from 'vitest';
import { NAME, rig_plan, walks, type Plan } from './formal-tag-index-rig.ts';

vi.mock('$app/env', () => ({ building: false, dev: false, version: 'test' }));

it('the real server half and its clears by source take every step of the design TagIndex at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 300_000);

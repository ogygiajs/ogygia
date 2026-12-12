import { expect, it } from 'vitest';
import { NAME, rig_plan, walks, type Plan } from './formal-stage-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it('a real stage takes every step of the design Stage at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Sized;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

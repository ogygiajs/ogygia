import { expect, it } from 'vitest';
import { NAME, rig_plan, walks, type Plan } from './formal-queue-rules-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it('the real pass queue takes every step of the design QueueRules at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Sized;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

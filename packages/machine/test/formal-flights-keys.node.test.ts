import { expect, it } from 'vitest';
import { ROOM, WORLD, rig_plan, walks, type Plan } from './formal-flights-keys-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it.each([ROOM, WORLD])(
	'the real flights takes every step of the design %s at the rig’s sizes, compared with the design after each',
	async (name) => {
		const plan = rig_plan(name) as unknown as Sized;
		expect(plan.walks.length).toBeGreaterThan(0);
		expect(await walks(name, plan, true)).toEqual([]);
	},
	600_000
);

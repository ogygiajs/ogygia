/**
 * The designs FlightsRoom and FlightsWorld walked from where each planted bug forks, at that bug's
 * sizes: too long for every pull request, so it runs in the `formal-rig` job (e2e.yml), and
 * `packages/machine/vitest.config.ts` leaves it out of every other run.
 */
import { expect, it } from 'vitest';
import { ROOM, WORLD, rig_clean_plans, walks, type Plan } from './formal-flights-keys-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it.each([ROOM, WORLD])(
	"the code takes every step of the design %s at each planted bug's sizes, from where the bugs fork",
	async (name) => {
		const plans = rig_clean_plans(name) as unknown as Sized[];
		expect(plans.length).toBeGreaterThan(0);
		const differed: string[] = [];
		for (const plan of plans) differed.push(...(await walks(name, plan, true)));
		expect(differed).toEqual([]);
	},
	600_000
);

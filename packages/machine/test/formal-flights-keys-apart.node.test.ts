/**
 * The real flights told apart from each planted bug of the designs FlightsRoom and FlightsWorld,
 * walked along: each bug's plan is drawn from its own model run, too long for every pull request,
 * so it runs in the `formal-rig` job (e2e.yml), and `packages/machine/vitest.config.ts` leaves it
 * out of every other run.
 */
import { expect, it } from 'vitest';
import { ROOM, WORLD, rig_bug_plan, told, walks, type Plan } from './formal-flights-keys-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it.each([ROOM, WORLD])(
	'each planted bug of %s not in today, walked along, the code is told apart from',
	async (name) => {
		const missed: string[] = [];
		for (const bug of told(name)) {
			const plan = rig_bug_plan(name, bug) as unknown as Sized;
			if ((await walks(name, plan, true)).length === 0) missed.push(bug);
		}
		expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
	},
	600_000
);

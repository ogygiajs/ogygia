/**
 * The real outbox told apart from each planted bug of the design OutboxRetries, walked along: each bug's plan is
 * drawn from its own model run, minutes on CI, too long for every pull request, so it runs in the
 * `formal-rig` job (e2e.yml), and `packages/machine/vitest.config.ts` leaves it out of every other
 * run.
 */
import { expect, it } from 'vitest';
import { NAME, rig_bug_plan, told, walks, type Plan } from './formal-outbox-retries-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told(NAME)) {
		const plan = rig_bug_plan(NAME, bug) as unknown as Sized;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 600_000);

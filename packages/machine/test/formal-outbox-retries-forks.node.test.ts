/**
 * The design OutboxRetries walked from where each planted bug forks, at that bug's sizes: minutes on CI, too
 * long for every pull request, so it runs in the `formal-rig` job (e2e.yml), and
 * `packages/machine/vitest.config.ts` leaves it out of every other run.
 */
import { expect, it } from 'vitest';
import { NAME, rig_clean_plans, walks, type Plan } from './formal-outbox-retries-rig.ts';

type Sized = Plan & { sizes: Readonly<Record<string, string>> };

it("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = rig_clean_plans(NAME) as unknown as Sized[];
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 600_000);

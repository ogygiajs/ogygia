/**
 * The design PeerMount walked from where each planted bug forks, at that bug's sizes: about 520,000
 * steps, too many for every pull request, so it runs in the `formal-rig` job (e2e.yml), and
 * `packages/federation/vitest.config.ts` leaves it out of every other run.
 */
import { afterAll, expect, it } from 'vitest';
import { close, NAME, rig_clean_plans, walks, type Plan } from './formal-peer-mount-rig.ts';

afterAll(close);

it("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = rig_clean_plans(NAME) as unknown as Plan[];
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 1_800_000);

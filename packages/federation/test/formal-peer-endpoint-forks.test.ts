/**
 * The design PeerEndpoint walked from where each planted bug forks, at that bug's sizes: it runs in
 * the `formal-rig` job (e2e.yml), and `packages/federation/vitest.config.ts` leaves it out of every
 * other run.
 */
import { expect, it } from 'vitest';
import { NAME, rig_clean_plans, walks } from './formal-peer-endpoint-rig.ts';

it("the code takes every step of the design at each planted bug's sizes, from where the bugs fork", async () => {
	const plans = rig_clean_plans(NAME);
	expect(plans.length).toBeGreaterThan(0);
	const differed: string[] = [];
	for (const plan of plans) differed.push(...(await walks(plan, true)));
	expect(differed).toEqual([]);
}, 600_000);

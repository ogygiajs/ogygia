/**
 * The designs Mailbox and MailboxWaits walked from where each planted bug forks, at that bug's
 * sizes: minutes on CI, too long for every pull request, so it runs in the `formal-rig` job
 * (e2e.yml), and `packages/machine/vitest.config.ts` leaves it out of every other run.
 */
import { expect, it } from 'vitest';
import * as mailbox from './formal-mailbox-rig.ts';
import * as waits from './formal-mailbox-waits-rig.ts';

type Sized = mailbox.Plan & { sizes: Readonly<Record<string, string>> };

for (const rig of [mailbox, waits])
	it(`the code takes every step of the design ${rig.NAME} at each planted bug's sizes, from where the bugs fork`, async () => {
		const plans = mailbox.rig_clean_plans(rig.NAME) as unknown as Sized[];
		expect(plans.length).toBeGreaterThan(0);
		const differed: string[] = [];
		for (const plan of plans) differed.push(...(await rig.walks(plan, true)));
		expect(differed).toEqual([]);
	}, 600_000);

/**
 * The real mailbox told apart from each planted bug of the designs Mailbox and MailboxWaits, walked
 * along: each bug's plan is drawn from its own model run, minutes on CI, too long for every pull
 * request, so it runs in the `formal-rig` job (e2e.yml), and `packages/machine/vitest.config.ts`
 * leaves it out of every other run.
 */
import { expect, it } from 'vitest';
import * as mailbox from './formal-mailbox-rig.ts';
import * as waits from './formal-mailbox-waits-rig.ts';

type Sized = mailbox.Plan & { sizes: Readonly<Record<string, string>> };

for (const rig of [mailbox, waits])
	it(`each planted bug of ${rig.NAME} not in today, walked along, the code is told apart from`, async () => {
		const missed: string[] = [];
		for (const bug of mailbox.told(rig.NAME)) {
			const plan = mailbox.rig_bug_plan(rig.NAME, bug) as unknown as Sized;
			if ((await rig.walks(plan, true)).length === 0) missed.push(bug);
		}
		expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
	}, 600_000);

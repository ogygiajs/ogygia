import { expect, it } from 'vitest';
import * as mailbox from './formal-mailbox-rig.ts';
import * as waits from './formal-mailbox-waits-rig.ts';

type Sized = mailbox.Plan & { sizes: Readonly<Record<string, string>> };

for (const rig of [mailbox, waits])
	it(`the real mailbox takes every step of the design ${rig.NAME} at the rig’s sizes, compared with the design after each`, async () => {
		const plan = mailbox.rig_plan(rig.NAME) as unknown as Sized;
		expect(plan.walks.length).toBeGreaterThan(0);
		expect(await rig.walks(plan, true)).toEqual([]);
	}, 600_000);

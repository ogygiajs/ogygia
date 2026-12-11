import { afterAll, expect, it } from 'vitest';
import {
	close,
	NAME,
	rig_bug_plan,
	rig_plan,
	told,
	walks,
	type Plan
} from './formal-peer-mount-rig.ts';

afterAll(close);

it('the real peer handle, mounts and thaw handle take every step of the design PeerMount at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 120_000);

it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told()) {
		const plan = rig_bug_plan(NAME, bug) as unknown as Plan;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 600_000);

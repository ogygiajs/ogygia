import { expect, it, vi } from 'vitest';
import { NAME, rig_bug_plan, told, walks, type Plan } from './formal-stored-page-rig.ts';

vi.mock('$app/env', () => ({ building: false, dev: false, version: 'test' }));

it('each planted bug not in today, walked along, the code is told apart from', async () => {
	const missed: string[] = [];
	for (const bug of told()) {
		const plan = rig_bug_plan(NAME, bug) as unknown as Plan;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 1_200_000);

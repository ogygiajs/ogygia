import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { rig_setup, rig_teardown, told_here, walks, NAME } from './formal-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

test('each planted bug not in today, walked along, the code is told apart from', async () => {
	const told = await told_here();
	const missed: string[] = [];
	let next = told.length > 0 ? commands.formal_rig(NAME, told[0]!) : null;
	for (const [i, bug] of told.entries()) {
		const plan = await next!;
		next = i + 1 < told.length ? commands.formal_rig(NAME, told[i + 1]!) : null;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 2_400_000);

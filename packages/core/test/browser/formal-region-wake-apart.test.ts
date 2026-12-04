// THE REGION WAKE RIG, TOLD APART (internal/notes/FORMAL.md): each planted bug of RegionWake not in
// `today`, walked along to each step it adds, the code must differ from it somewhere on the way. It
// checks the rig itself (that it sees what each bug changes), so it runs in Chromium in its own job
// (e2e.yml `formal-rig`, in parts: each part tells its share of the planted bugs apart): nightly,
// and when the runtime, the formal area or a rig changes. Only with OGYGIA_FORMAL_RIG=1
// (vitest.config.ts leaves it out of every other run).
import { afterAll, beforeAll, expect, test } from 'vitest';
import { commands } from 'vitest/browser';
import { in_shard, NAME, rig_setup, rig_teardown, walks } from './formal-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

test('each planted bug not in today, walked along, the code is told apart from', async () => {
	const { planted, today, unseen } = await commands.formal_rig_bugs(NAME);
	const told = planted
		.filter((bug) => !today.includes(bug) && !unseen.includes(bug))
		.filter((_, i) => in_shard(i));
	const missed: string[] = [];
	let next = told.length > 0 ? commands.formal_rig(NAME, told[0]!) : null;
	for (const [i, bug] of told.entries()) {
		const plan = await next!;
		next = i + 1 < told.length ? commands.formal_rig(NAME, told[i + 1]!) : null;
		if ((await walks(plan, true)).length === 0) missed.push(bug);
	}
	expect(missed, 'planted bugs the code walked along without differing').toEqual([]);
}, 2_400_000);

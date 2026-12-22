import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	rig_plan,
	rig_setup,
	rig_teardown,
	walks,
	type Plan
} from './formal-first-visit-race-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it("core's real handle and a real flags instance answer a browser's racing first requests along every step of the design FirstVisitRace at the rig’s sizes, compared with the design after each", async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

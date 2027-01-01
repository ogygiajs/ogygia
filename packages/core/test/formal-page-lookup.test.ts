import { afterAll, beforeAll, expect, it } from 'vitest';
import {
	NAME,
	TWO_PLACES,
	rig_plan,
	rig_setup,
	rig_teardown,
	walks,
	type Plan
} from './formal-page-lookup-rig.ts';

beforeAll(rig_setup);
afterAll(rig_teardown);

it('the real page lookups of a process take every step of the design PageLookup at the rig’s sizes, compared with the design after each', async () => {
	const plan = rig_plan(NAME) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

it('the real page lookups take every step of the design PageLookup at 2 places too, where a load ends while another holds its place', async () => {
	const plan = rig_plan(NAME, TWO_PLACES) as unknown as Plan;
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

import { expect, it } from 'vitest';
import { NAME, rig_plan, walks } from './formal-peer-probe-rig.ts';

it('the real peer probe takes every step of the design PeerProbe, compared with the design after each', async () => {
	const plan = rig_plan(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

import { expect, it } from 'vitest';
import { NAME, rig_plan, walks } from './formal-peer-endpoint-rig.ts';

it("the real hole that forwards to a peer's region endpoint takes every step of the design PeerEndpoint, compared with the design after each", async () => {
	const plan = rig_plan(NAME);
	expect(plan.walks.length).toBeGreaterThan(0);
	expect(await walks(plan, true)).toEqual([]);
}, 600_000);

import { expect, it } from 'vitest';
import { rig_arrival, rig_clear, rig_gate, rig_on_call } from './browser/fixtures/rig-hooks.ts';

type RigState = {
	gates: Record<string, unknown>;
	arrivals: Record<string, unknown>;
	called: ((code: string) => undefined) | null;
};

const rig = (): RigState => (globalThis as unknown as { __og_rig: RigState }).__og_rig;

it('rig_clear forgets every gate and arrival the rigs waited on, and keeps the on-call hook', () => {
	const gate = rig_gate('walk-a');
	const arrival = rig_arrival('walk-a');
	const called = (): undefined => undefined;
	rig_on_call(called);
	rig_clear();
	expect(rig().gates).toEqual({});
	expect(rig().arrivals).toEqual({});
	expect(rig().called).toBe(called);
	expect(rig_gate('walk-a')).not.toBe(gate);
	expect(rig_arrival('walk-a')).not.toBe(arrival);
});

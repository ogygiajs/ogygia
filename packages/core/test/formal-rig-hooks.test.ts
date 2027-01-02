import assert from 'node:assert/strict';
import { it } from 'node:test';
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
	assert.deepEqual(rig().gates, {});
	assert.deepEqual(rig().arrivals, {});
	assert.equal(rig().called, called);
	assert.notEqual(rig_gate('walk-a'), gate);
	assert.notEqual(rig_arrival('walk-a'), arrival);
});

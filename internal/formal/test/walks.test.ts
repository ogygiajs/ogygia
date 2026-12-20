import assert from 'node:assert/strict';
import { it } from 'node:test';
import { coverage, walks, type Graph } from '../src/graph.ts';
import { MODELS } from '../src/models.ts';
import { rig_plan } from '../src/rigs.ts';

it('walks take every pair of steps one right after the other, not only every step', () => {
	const g: Graph = {
		states: [{ s: 0 }, { s: 1 }, { s: 2 }, { s: 3 }],
		init: [0],
		edges: [
			[0, 1],
			[0, 2],
			[1, 3],
			[2, 1]
		]
	};
	assert.deepEqual(coverage(g, walks(g)), { steps: [4, 4], pairs: [3, 3] });
});

it('each rig walks every pair of steps one right after the other of its design', () => {
	for (const m of MODELS) {
		if (m.rig === undefined) continue;
		const plan = rig_plan(m.name);
		const { steps, pairs } = coverage(plan, plan.walks);
		assert.equal(steps[0], steps[1], `${m.name}: ${steps[0]} of ${steps[1]} steps walked`);
		assert.equal(pairs[0], pairs[1], `${m.name}: ${pairs[0]} of ${pairs[1]} pairs walked`);
	}
});

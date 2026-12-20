import assert from 'node:assert/strict';
import { it } from 'node:test';
import { walks, type Graph } from '../src/graph.ts';
import { MODELS } from '../src/models.ts';
import { rig_plan } from '../src/rigs.ts';

/** Each pair of steps one right after the other that `g` has, by its states, and those `ws` take. */
function pairs(g: Graph, ws: readonly number[][]): { all: Set<string>; taken: Set<string> } {
	const out_of = g.states.map((): number[] => []);
	for (const [a, b] of g.edges) out_of[a]!.push(b);
	const all = new Set<string>();
	for (const [a, b] of g.edges) for (const d of out_of[b]!) all.add(`${a}>${b}>${d}`);
	const taken = new Set<string>();
	for (const w of ws)
		for (let i = 2; i < w.length; i++) taken.add(`${w[i - 2]}>${w[i - 1]}>${w[i]}`);
	return { all, taken };
}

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
	const { all, taken } = pairs(g, walks(g));
	assert.deepEqual(
		[...all].filter((p) => !taken.has(p)),
		[]
	);
});

it('each rig walks every pair of steps one right after the other of its design', () => {
	for (const m of MODELS) {
		if (m.rig === undefined) continue;
		const plan = rig_plan(m.name);
		const { all, taken } = pairs(plan, plan.walks);
		assert.equal(taken.size, all.size, `${m.name}: ${taken.size} of ${all.size} pairs walked`);
	}
});

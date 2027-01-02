import assert from 'node:assert/strict';
import { it } from 'node:test';
import { coverage, walks, type Graph } from '../src/graph.ts';
import { MODELS } from '../src/models.ts';
import { rig_bug_plan, rig_plan } from '../src/rigs.ts';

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

it('a planted bug a rig says today hides adds no step beside today, so it is told the day today changes', () => {
	for (const m of MODELS)
		for (const bug of Object.keys(m.rig?.hidden ?? {}))
			assert.equal(
				rig_bug_plan(m.name, bug).walks.length,
				0,
				`${m.name}: ${bug} is hidden by today, but planted beside it adds steps: take it out of hidden, and the rig must tell it`
			);
});

/** A small seeded generator (mulberry32): the same seed draws the same graph. */
function seeded(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** A random graph of dead ends, self-loops and two start states, each state reached from a start,
 *  with no two steps between the same two states. */
function drawn(seed: number): Graph {
	const rand = seeded(seed);
	const n = 3 + Math.floor(rand() * 8);
	const wanted = new Set<string>();
	for (let i = 0; i < n * 2; i++) wanted.add(`${Math.floor(rand() * n)}>${Math.floor(rand() * n)}`);
	const init = [0, 1];
	const reached = new Set(init);
	for (let again = true; again;) {
		again = false;
		for (const key of wanted) {
			const [a, b] = key.split('>').map(Number) as [number, number];
			if (reached.has(a) && !reached.has(b)) again = reached.add(b).size > 0;
		}
	}
	const kept = [...reached].sort((a, b) => a - b);
	const at = new Map(kept.map((s, i) => [s, i]));
	const edges: Array<[number, number]> = [];
	for (const key of wanted) {
		const [a, b] = key.split('>').map(Number) as [number, number];
		if (reached.has(a)) edges.push([at.get(a)!, at.get(b)!]);
	}
	return { states: kept.map((s) => ({ s })), init: [0, 1], edges };
}

it('walks take every pair of steps of a graph with dead ends, self-loops, two starts and a place to end', () => {
	for (let seed = 1; seed <= 200; seed++) {
		const g = drawn(seed);
		const out_of = g.states.map((_, s) => g.edges.filter(([a]) => a === s));
		let every = 0;
		for (const [, b] of g.edges) every += out_of[b]!.length;
		const reaches = (from: number, ok: (s: number) => boolean): boolean => {
			const seen = new Set([from]);
			for (const s of seen) {
				if (ok(s)) return true;
				for (const [, b] of out_of[s]!) seen.add(b);
			}
			return false;
		};
		for (const ends of [undefined, (s: { s?: unknown }) => (s.s as number) % 2 === 0]) {
			const ws = walks(g, ends);
			const { steps, pairs } = coverage(g, ws);
			assert.deepEqual(pairs, [every, every], `seed ${seed}: pairs`);
			assert.deepEqual(steps, [g.edges.length, g.edges.length], `seed ${seed}: steps`);
			for (const w of ws) {
				assert.ok(g.init.includes(w[0]!), `seed ${seed}: a walk starts at a start`);
				if (ends === undefined) continue;
				const last = w.at(-1)!;
				const may = reaches(last, (s) => ends(g.states[s]!));
				assert.equal(may, ends(g.states[last]!), `seed ${seed}: a walk ends where it may`);
			}
		}
	}
});

it('walks a graph of 50k+ states in linear time, not the square of its steps', () => {
	const leaves = 60_000;
	const g: Graph = {
		states: Array.from({ length: leaves + 1 }, (_, s) => ({ s })),
		init: [0],
		edges: Array.from({ length: leaves }, (_, i): [number, number] => [0, i + 1])
	};
	const started = performance.now();
	const ws = walks(g);
	const elapsed = performance.now() - started;
	assert.deepEqual(coverage(g, ws), { steps: [leaves, leaves], pairs: [0, 0] });
	assert.ok(
		elapsed < 5_000,
		`walks() took ${Math.round(elapsed)} ms on ${g.states.length} states; it must stay linear`
	);
});

it('every rig walk starts at an init state and ends at a rest whenever one is reachable', () => {
	for (const m of MODELS) {
		if (m.rig === undefined) continue;
		const plan = rig_plan(m.name);
		const in_of = plan.states.map((): number[] => []);
		for (const [a, b] of plan.edges) in_of[b]!.push(a);
		const can_end = new Uint8Array(plan.states.length);
		const line: number[] = [];
		for (let s = 0; s < plan.states.length; s++)
			if (m.rig.rests(plan.states[s]!)) {
				can_end[s] = 1;
				line.push(s);
			}
		for (let i = 0; i < line.length; i++)
			for (const a of in_of[line[i]!]!)
				if (!can_end[a]) {
					can_end[a] = 1;
					line.push(a);
				}
		for (const w of plan.walks) {
			assert.ok(plan.init.includes(w[0]!), `${m.name}: a walk starts at an init state`);
			const last = w.at(-1)!;
			assert.equal(
				can_end[last] === 1,
				m.rig.rests(plan.states[last]!),
				`${m.name}: a walk ends at a rest when one is reachable`
			);
		}
	}
});

it('walks a 50k+ state graph with hub fan-out, pairs and rests in linear time', () => {
	const n = 24_000;
	const k = (i: number) => 5 + i;
	const r = (i: number) => 5 + n + i;
	const y = (j: number) => 5 + 2 * n + j;
	const edges: Array<[number, number]> = [];
	for (let i = 0; i < n; i++) edges.push([0, k(i)], [k(i), 1]);
	for (let i = 0; i < n; i++) edges.push([0, r(i)], [r(i), 2]);
	edges.push([2, 3], [3, 1], [1, 4]);
	for (let j = 0; j < n; j++) edges.push([4, y(j)]);
	const g: Graph = {
		states: Array.from({ length: 5 + 3 * n }, (_, s) => ({ s })),
		init: [0],
		edges
	};
	const leaves_from = 5 + 2 * n;
	const started = performance.now();
	const ws = walks(g, (s) => (s.s as number) >= leaves_from);
	const elapsed = performance.now() - started;
	assert.deepEqual(coverage(g, ws), {
		steps: [edges.length, edges.length],
		pairs: [5 * n + 2, 5 * n + 2]
	});
	for (const w of ws) {
		assert.equal(w[0], 0);
		assert.ok(w.at(-1)! >= leaves_from);
	}
	assert.ok(
		elapsed < 2_000,
		`walks() took ${Math.round(elapsed)} ms on ${g.states.length} states with hub fan-out; it must stay linear`
	);
});

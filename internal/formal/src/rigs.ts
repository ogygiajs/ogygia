/**
 * THE RIGS: a design a browser test drives the real code along, step by step, over every step of
 * its state graph at the rig's sizes (smaller than the model's), comparing what the code shows with
 * the design's state after each one (internal/notes/FORMAL.md).
 *
 * - `sizes`: the rig's constants.
 * - `rests`: a state a walk may end in (nothing of the code's half done, so the next walk starts
 *   clean).
 * - `test`: the browser test that drives it, from the repository root.
 * - `unseen`: the planted bugs no step of the rig can tell from the design, each with why. Every
 *   other planted bug the rig must tell: walked along the graph of the design with that bug
 *   planted, the code differs from it at some step.
 */
import { state_graph, walk_through, walks, type Graph, type State } from './graph.ts';
import { MODELS } from './models.ts';

export interface Rig {
	readonly name: string;
	readonly sizes: Readonly<Record<string, string>>;
	readonly rests: (s: State) => boolean;
	readonly test: string;
	readonly unseen: Readonly<Record<string, string>>;
}

export const RIGS: readonly Rig[] = [
	{
		name: 'RegionWake',
		sizes: { Regions: '{"r1", "r2"}', MaxVisits: '2', MaxLeaves: '1' },
		rests: (s) => s.stack === 'none' && s.due === false,
		test: 'packages/core/test/browser/formal-region-wake.test.ts',
		unseen: {
			no_detached_check:
				'two teardown checks of one region before one checkpoint take two leaves; the rig takes one (MaxLeaves 1)',
			throw_keeps_stack:
				'the rig gives each turn by hand, so a drain that would give no later turn is not one it sees (the model holds it, by DEADLOCK)'
		}
	}
];

export interface Plan extends Graph {
	readonly walks: number[][];
	readonly bugs: readonly string[];
}

function rig_of(name: string): { rig: Rig; today: string[] } {
	const rig = RIGS.find((r) => r.name === name);
	const model = MODELS.find((m) => m.name === name);
	if (rig === undefined || model === undefined) throw new Error(`formal: no rig ${name}`);
	return { rig, today: model.today.map((t) => t.bug) };
}

/** What a rig walks: the graph of its design at its sizes with the model's `today` planted, and
 *  the walks that take every step of it. */
export function rig_plan(name: string): Plan {
	const { rig, today } = rig_of(name);
	const g = state_graph(name, rig.sizes, today);
	return { ...g, walks: walks(g, rig.rests), bugs: today };
}

/**
 * Where a rig looks for `bug`: the graph of the design with it planted beside `today`, and a walk
 * to each step of it the design without it never takes (from a state the two share), on to a rest.
 * The code walked along the design so far, so a rig that tells the bug tells it on one of these.
 */
export function rig_bug_plan(name: string, bug: string): Plan {
	const { rig, today } = rig_of(name);
	const clean = state_graph(name, rig.sizes, today);
	const known = new Set(clean.states.map((s) => JSON.stringify(s)));
	const steps = new Set(
		clean.edges.map(
			([a, b]) => `${JSON.stringify(clean.states[a])}>${JSON.stringify(clean.states[b])}`
		)
	);
	const planted = [...today, bug];
	const g = state_graph(name, rig.sizes, planted);
	const key = (s: number) => JSON.stringify(g.states[s]);
	const old = (e: number) => steps.has(`${key(g.edges[e]![0])}>${key(g.edges[e]![1])}`);
	const out = g.edges.flatMap((edge, e) => {
		if (old(e) || !known.has(key(edge[0]))) return [];
		const walk = walk_through(g, e, old, rig.rests);
		return walk === null ? [] : [walk];
	});
	return { ...g, walks: out, bugs: planted };
}

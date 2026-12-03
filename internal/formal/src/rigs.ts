/**
 * THE RIGS: a design a browser test drives the real code along, step by step, over every step of
 * its state graph at the rig's sizes (smaller than the model's), comparing what the code shows with
 * the design's state after each one (internal/notes/FORMAL.md).
 *
 * - `sizes`: the rig's constants.
 * - `rests`: a state a walk may end in (nothing of the code's half done, so the next walk starts
 *   clean).
 * - `test`: the browser test that drives it, from the repository root.
 * - `bug_sizes`: for a planted bug that needs more of something than the rig's sizes give, the
 *   sizes its walks are drawn at instead (only its own walks: the rig's own stay small).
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
	readonly bug_sizes?: Readonly<Record<string, Readonly<Record<string, string>>>>;
	readonly unseen: Readonly<Record<string, string>>;
}

type ByRegion<T> = Readonly<Record<string, T>>;

/** RegionWake: microtasks the runtime queued and has not run (the design's `Pending`). */
function wake_pending(s: State): boolean {
	const any = <T>(v: unknown, is: (x: T) => boolean) => Object.values(v as ByRegion<T>).some(is);
	return (
		any<number>(s.checks, (c) => c > 0) ||
		any<string>(s.run, (r) => ['asking', 'landed', 'broke', 'returned', 'threw'].includes(r)) ||
		any<boolean>(s.fx, (f) => f) ||
		any<unknown[]>(s.owed_say, (o) => o.length > 0)
	);
}

export const RIGS: readonly Rig[] = [
	{
		name: 'RegionWake',
		sizes: { Regions: '{"r1", "r2"}', MaxVisits: '2', MaxLeaves: '1' },
		rests: (s) =>
			(s.call as { kind: string }).kind === 'none' &&
			!wake_pending(s) &&
			Object.values(s.late as ByRegion<unknown[]>).every((l) => l.length === 0),
		test: 'packages/core/test/browser/formal-region-wake.test.ts',
		bug_sizes: { no_detached_check: { MaxLeaves: '2' } },
		unseen: {
			throw_keeps_stack:
				'the rig gives each turn by hand, so a drain that would give no later turn is not one it sees (the model holds it, by DEADLOCK)'
		}
	}
];

export interface Plan extends Graph {
	readonly walks: number[][];
	readonly bugs: readonly string[];
	/** For a planted bug's plan: the design without it, at the bug's sizes, walked through every
	 *  step it takes from each state where the bug adds one. The code must take these as the design
	 *  does, so a bug the code has is seen at the bug's sizes too, not only told apart. */
	readonly clean?: Graph & { readonly walks: number[][] };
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
	const sizes = { ...rig.sizes, ...rig.bug_sizes?.[bug] };
	const clean = state_graph(name, sizes, today);
	const known = new Set(clean.states.map((s) => JSON.stringify(s)));
	const steps = new Set(
		clean.edges.map(
			([a, b]) => `${JSON.stringify(clean.states[a])}>${JSON.stringify(clean.states[b])}`
		)
	);
	const planted = [...today, bug];
	const g = state_graph(name, sizes, planted);
	const key = (s: number) => JSON.stringify(g.states[s]);
	const olds = g.edges.map(([a, b]) => steps.has(`${key(a)}>${key(b)}`));
	const old = (e: number) => olds[e]!;
	const forks = new Set<string>();
	const out = g.edges.flatMap((edge, e) => {
		if (old(e) || !known.has(key(edge[0]))) return [];
		const walk = walk_through(g, e, old, rig.rests);
		if (walk === null) return [];
		forks.add(key(edge[0]));
		return [walk];
	});
	const clean_walks = clean.edges.flatMap((edge, e) => {
		if (!forks.has(JSON.stringify(clean.states[edge[0]]))) return [];
		const walk = walk_through(clean, e, () => true, rig.rests);
		return walk === null ? [] : [walk];
	});
	return { ...trim(g, out), bugs: planted, clean: trim(clean, clean_walks) };
}

/** `g` cut down to what `walks` go through (a browser command sends it whole): its states, and no
 *  steps but those of the walks. */
function trim(g: Graph, walks: number[][]): Graph & { walks: number[][] } {
	const index = new Map<number, number>();
	const states: State[] = [];
	const at = (s: number) => {
		let i = index.get(s);
		if (i === undefined) {
			i = states.length;
			index.set(s, i);
			states.push(g.states[s]!);
		}
		return i;
	};
	const out = walks.map((w) => w.map(at));
	const edges = [...new Set(out.flatMap((w) => w.slice(1).map((s, i) => `${w[i]}>${s}`)))].map(
		(e) => e.split('>').map(Number) as [number, number]
	);
	return { states, init: [...new Set(out.map((w) => w[0]!))], edges, walks: out };
}

/**
 * A design's state graph, for a rig that drives the real code along it: every state the design
 * reaches from its start (with the bugs `bugs` planted), and every step between two states, each a
 * state's variables as JSON. The checker prints them as it goes (`Dump` on each state it finds,
 * `Edges` on each step it takes), so the graph is the checker's own, never a second reading of the
 * design.
 *
 * `walks` covers it: walks from the start that, between them, take every step of the graph.
 */
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { run_check } from './checker.ts';
import { MODELS, type Model } from './models.ts';
import { config, formal_modules, root_of } from './run.ts';

/** One state: each variable of the design by name, as JSON. */
export type State = Readonly<Record<string, unknown>>;

export interface Graph {
	readonly states: readonly State[];
	/** The states it starts in. */
	readonly init: readonly number[];
	/** Each step, from a state to another (a step that changes nothing is left out). */
	readonly edges: ReadonlyArray<readonly [number, number]>;
}

/** The names in a design's `vars == <<...>>`, in order. */
function var_names(text: string): string[] {
	const at = /^vars == <<([^>]*)>>/m.exec(text);
	if (at === null) throw new Error('formal: the design defines no vars == <<...>>');
	return at[1]!.split(',').map((v) => v.trim());
}

/** The state graph of `name` at `constants` (its model's, by default), with `bugs` planted. */
export function state_graph(
	name: string,
	constants?: Readonly<Record<string, string>>,
	bugs: readonly string[] = []
): Graph {
	const found = MODELS.find((m) => m.name === name);
	if (found === undefined) throw new Error(`formal: no model ${name}`);
	const m: Model = { ...found, constants: constants ?? found.constants };
	const modules = formal_modules();
	const names = var_names(modules[m.name]!);
	const record = (prime: string) => `[${names.map((v) => `${v} |-> ${v}${prime}`).join(', ')}]`;
	const states: State[] = [];
	const index = new Map<string, number>();
	const at = (json: string): number => {
		let i = index.get(json);
		if (i === undefined) {
			i = states.length;
			index.set(json, i);
			states.push(JSON.parse(json) as State);
		}
		return i;
	};
	const collect = (from_init: boolean): Array<[string, ...string[]]> => {
		const root = root_of(m, from_init);
		const name = `Graph_${m.name}`;
		const text = dedent`
			---- MODULE ${name} ----
			EXTENDS ${root.name}, TLC, Json
			Dump == PrintT(ToJson(<<"s", ${record('')}>>))
			Edges == [][PrintT(ToJson(<<"e", ${record('')}, ${record("'")}>>))]_vars
			====
		`;
		const out: Array<[string, ...string[]]> = [];
		const checked = run_check(
			name,
			{ ...modules, [root.name]: root.text, [name]: `${text}\n` },
			config(m, bugs, ['Dump'], from_init ? [] : ['Edges'], from_init ? 'InitOnly' : 'Spec'),
			(line) => {
				const parts = JSON.parse(JSON.parse(line) as string) as [string, ...unknown[]];
				out.push([parts[0], ...parts.slice(1).map((p) => JSON.stringify(p))]);
			}
		);
		if (checked.result.status === 'error' || checked.result.status === 'init-error')
			throw new Error(
				`formal: the graph of ${m.name} could not be drawn: ${checked.result.message ?? ''}`
			);
		return out;
	};
	const init = collect(true).map(([, s]) => at(s!));
	const edges: Array<readonly [number, number]> = [];
	const seen = new Set<string>();
	for (const [kind, a, b] of collect(false)) {
		if (kind === 's') at(a!);
		if (kind !== 'e' || a === b) continue;
		const key = `${at(a!)}>${at(b!)}`;
		if (seen.has(key)) continue;
		seen.add(key);
		edges.push([at(a!), at(b!)]);
	}
	return { states, init: [...new Set(init)], edges };
}

/**
 * Walks that between them take every step of `g`: each starts at a start state, takes a step not
 * yet taken while there is one, else goes by the fewest steps to the nearest state that has one,
 * and ends where none is left within reach. `ends_at(state)` says where a walk may end (a rig ends
 * a walk only where nothing of the code's is half done): a walk goes on to the nearest such state.
 */
function paths(g: Graph, may: (e: number) => boolean = () => true) {
	const out_of = g.states.map((): number[] => []);
	g.edges.forEach(([a], e) => {
		if (may(e)) out_of[a]!.push(e);
	});
	const path_to = (from: number, done: (s: number) => boolean): number[] | null => {
		const back = new Map<number, number>([[from, -1]]);
		const line = [from];
		for (let i = 0; i < line.length; i++) {
			const s = line[i]!;
			if (done(s)) {
				const steps: number[] = [];
				for (let at = s; at !== from; at = g.edges[back.get(at)!]![0]) steps.unshift(back.get(at)!);
				return steps;
			}
			for (const e of out_of[s]!) {
				const to = g.edges[e]![1];
				if (back.has(to)) continue;
				back.set(to, e);
				line.push(to);
			}
		}
		return null;
	};
	return { out_of, path_to };
}

/**
 * For each step `e` asked of it: the shortest walk from a start to `e` by the steps `may` allows,
 * then `e`, then on by any steps to the nearest state `ends_at` allows; null when `may` gives no
 * way there. (The steps out of each state are listed once, for every step asked.)
 */
export function walks_through(
	g: Graph,
	may: (e: number) => boolean,
	ends_at: (s: State) => boolean
): (e: number) => number[] | null {
	const before = paths(g, may);
	const after = paths(g);
	return (e) => {
		const [from, to] = g.edges[e]!;
		for (const start of g.init) {
			const there = before.path_to(start, (s) => s === from);
			if (there === null) continue;
			const home = after.path_to(to, (s) => ends_at(g.states[s]!)) ?? [];
			const walk = [start];
			for (const step of [...there, e, ...home]) walk.push(g.edges[step]![1]);
			return walk;
		}
		return null;
	};
}

export function walks(g: Graph, ends_at: (s: State) => boolean = () => true): number[][] {
	const { out_of, path_to } = paths(g);
	const untaken = new Set(g.edges.map((_, e) => e));
	const result: number[][] = [];
	while (untaken.size > 0) {
		const start = g.init.find((i) => path_to(i, (s) => out_of[s]!.some((e) => untaken.has(e))));
		if (start === undefined) break;
		const walk = [start];
		let here = start;
		for (;;) {
			const next = out_of[here]!.find((e) => untaken.has(e));
			const steps =
				next !== undefined ? [next] : path_to(here, (s) => out_of[s]!.some((e) => untaken.has(e)));
			if (steps === null) break;
			for (const e of steps) {
				untaken.delete(e);
				here = g.edges[e]![1];
				walk.push(here);
			}
		}
		const home = path_to(here, (s) => ends_at(g.states[s]!));
		for (const e of home ?? []) {
			untaken.delete(e);
			walk.push(g.edges[e]![1]);
		}
		result.push(walk);
	}
	return result;
}

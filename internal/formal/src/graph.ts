/**
 * A design's state graph, for a rig that drives the real code along it: every state the design
 * reaches from its start (with the bugs `bugs` planted), and every step between two states, each a
 * state's variables as JSON. The checker prints them as it goes (`Dump` on each state it finds,
 * `Edges` on each step it takes), so the graph is the checker's own, never a second reading of the
 * design.
 *
 * `walks` covers it: walks from the start that, between them, take every pair of steps of the graph
 * one right after the other, so every step too (1-switch coverage, Chow 1978).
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
	bugs: readonly string[] = [],
	run: typeof run_check = run_check
): Graph {
	const found = MODELS.find((m) => m.name === name);
	if (found === undefined) throw new Error(`formal: no model ${name}`);
	const m: Model = { ...found, constants: constants ?? found.constants };
	const constants_text = Object.entries(m.constants)
		.map(([k, v]) => `${k} = ${v}`)
		.join(', ');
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
		const checked = run(
			name,
			{ ...modules, [root.name]: root.text, [name]: `${text}\n` },
			config(m, bugs, ['Dump'], from_init ? [] : ['Edges'], from_init ? 'InitOnly' : 'Spec'),
			(line) => {
				const parts = JSON.parse(JSON.parse(line) as string) as [string, ...unknown[]];
				out.push([parts[0], ...parts.slice(1).map((p) => JSON.stringify(p))]);
			}
		);
		if (checked.result.status === 'error' || checked.result.status === 'init-error') {
			const message = checked.result.message ?? '';
			if (/stack overflow/i.test(message))
				throw new Error(
					`formal: the graph of ${m.name} at ${constants_text} ran out of everystate's stack (recursion too deep): lower this rig's sizes in models.ts (rig.sizes or bug_sizes) so its graph draws within the stack`
				);
			throw new Error(`formal: the graph of ${m.name} could not be drawn: ${message}`);
		}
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
 * The steps out of each state that `may` allows, and the fewest of them from a state to the
 * nearest one `done` says (null when none is in reach).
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

/**
 * Walks that between them take every pair of steps of `g` one right after the other (and each step
 * a walk can start with as its first): each starts at a start state, takes a step that makes a
 * pair not yet taken while there is one (one whose own pairs are not all taken first), else goes
 * by the fewest steps to the nearest such step, and ends where none is left within reach. So each
 * step is taken too. `ends_at(state)` says where a walk may end (a rig ends a walk only where
 * nothing of the code's is half done): a walk goes on to the nearest such state.
 */
export function walks(g: Graph, ends_at: (s: State) => boolean = () => true): number[][] {
	const { out_of, path_to } = paths(g);
	const count = g.edges.length;
	const place = new Int32Array(count);
	for (const out of out_of) out.forEach((e, i) => (place[e] = i));
	const first = new Int32Array(count + 1);
	g.edges.forEach(([, to], e) => (first[e + 1] = first[e]! + out_of[to]!.length));
	const taken = new Uint8Array(first[count]!);
	const left = Int32Array.from(g.edges, ([, to]) => out_of[to]!.length);
	const starts = new Set(g.init.flatMap((s) => out_of[s]!));
	let todo = taken.length + starts.size;
	const open = (last: number, e: number) =>
		last < 0 ? starts.has(e) : taken[first[last]! + place[e]!] === 0;
	const take = (last: number, e: number) => {
		if (!open(last, e)) return;
		todo--;
		if (last < 0) starts.delete(e);
		else {
			taken[first[last]! + place[e]!] = 1;
			left[last]!--;
		}
	};
	const back = new Int32Array(count);
	const seen = new Uint32Array(count);
	let round = 0;
	const jump = (here: number): number[] | null => {
		round++;
		const line: number[] = [];
		for (const e of out_of[here]!) {
			seen[e] = round;
			back[e] = -1;
			line.push(e);
		}
		for (let i = 0; i < line.length; i++) {
			const p = line[i]!;
			const to = g.edges[p]![1];
			if (left[p]! > 0) {
				const steps = [out_of[to]!.find((e) => open(p, e))!];
				for (let at = p; at >= 0; at = back[at]!) steps.unshift(at);
				return steps;
			}
			for (const e of out_of[to]!) {
				if (seen[e] === round) continue;
				seen[e] = round;
				back[e] = p;
				line.push(e);
			}
		}
		return null;
	};
	const next = (last: number, here: number): number[] | null => {
		let found = -1;
		for (const e of out_of[here]!) {
			if (!open(last, e)) continue;
			if (left[e]! > 0) return [e];
			if (found < 0) found = e;
		}
		return found >= 0 ? [found] : jump(here);
	};
	const result: number[][] = [];
	while (todo > 0) {
		let start = -1;
		let steps: number[] | null = null;
		for (const s of g.init) {
			steps = next(-1, s);
			if (steps !== null) {
				start = s;
				break;
			}
		}
		if (steps === null) break;
		const walk = [start];
		let here = start;
		let last = -1;
		while (steps !== null) {
			for (const e of steps) {
				take(last, e);
				last = e;
				here = g.edges[e]![1];
				walk.push(here);
			}
			steps = next(last, here);
		}
		for (const e of path_to(here, (s) => ends_at(g.states[s]!)) ?? []) {
			take(last, e);
			last = e;
			walk.push(g.edges[e]![1]);
		}
		result.push(walk);
	}
	return result;
}

/** How much of `g` `ws` walk: its steps taken of all, and its pairs of steps one right after the
 *  other taken of all (every step is reached from a start, so every pair is too). It keys a step by
 *  its two states, so two edges between the same two states would count as one; `state_graph` lists
 *  each such step once. */
export function coverage(
	g: Graph,
	ws: readonly (readonly number[])[]
): { steps: readonly [number, number]; pairs: readonly [number, number] } {
	const out_of = g.states.map((): number[] => []);
	for (const [a, b] of g.edges) out_of[a]!.push(b);
	let pairs = 0;
	for (const [, b] of g.edges) pairs += out_of[b]!.length;
	const steps = new Set<string>();
	const taken = new Set<string>();
	for (const w of ws)
		for (let i = 1; i < w.length; i++) {
			steps.add(`${w[i - 1]}>${w[i]}`);
			if (i > 1) taken.add(`${w[i - 2]}>${w[i - 1]}>${w[i]}`);
		}
	return { steps: [steps.size, g.edges.length], pairs: [taken.size, pairs] };
}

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
 * pair not yet taken while there is one (one whose own pairs are not all taken first), else
 * stitches within a fixed depth and visit budget to a nearby open pair, and ends where none is left.
 * So each step is taken too. `ends_at(state)` says where a walk may end (a rig ends a walk only
 * where nothing of the code's is half done): a walk goes on by the fewest steps to the nearest such
 * state. The start, end and pending-step structures are drawn once, so the work is linear in the
 * graph, its pairs and the steps walked.
 */
export function walks(g: Graph, ends_at: (s: State) => boolean = () => true): number[][] {
	const stitch_depth = 16;
	const stitch_budget = 512;
	const count = g.edges.length;
	const state_count = g.states.length;
	const from = new Int32Array(count);
	const to = new Int32Array(count);
	const out_of: number[][] = g.states.map((): number[] => []);
	for (let e = 0; e < count; e++) {
		const [a, b] = g.edges[e]!;
		from[e] = a;
		to[e] = b;
		out_of[a]!.push(e);
	}
	if (count === 0) return [];
	const place = new Int32Array(count);
	for (const out of out_of) out.forEach((e, i) => (place[e] = i));
	const first = new Int32Array(count + 1);
	for (let e = 0; e < count; e++) first[e + 1] = first[e]! + out_of[to[e]!]!.length;
	const taken = new Uint8Array(first[count]!);

	// The fewest steps from an init state to each state, as the edge into it (`-1` at an init state,
	// `-2` when unreachable).
	const parent_edge_from_init = new Int32Array(state_count).fill(-2);
	const queue: number[] = [];
	for (const s of g.init) {
		if (parent_edge_from_init[s] !== -2) continue;
		parent_edge_from_init[s] = -1;
		queue.push(s);
	}
	for (let head = 0; head < queue.length; head++) {
		const v = queue[head]!;
		for (const e of out_of[v]!) {
			const w = to[e]!;
			if (parent_edge_from_init[w] !== -2) continue;
			parent_edge_from_init[w] = e;
			queue.push(w);
		}
	}

	// The fewest steps from each state to the nearest state `ends_at` allows: the edge to take
	// next (`-1` when there already, `-2` when none is in reach).
	const in_of: number[][] = g.states.map((): number[] => []);
	for (let e = 0; e < count; e++) in_of[to[e]!]!.push(e);
	const next_edge_to_end = new Int32Array(state_count).fill(-2);
	queue.length = 0;
	for (let v = 0; v < state_count; v++) {
		if (!ends_at(g.states[v]!)) continue;
		next_edge_to_end[v] = -1;
		queue.push(v);
	}
	for (let head = 0; head < queue.length; head++) {
		const v = queue[head]!;
		for (const e of in_of[v]!) {
			const u = from[e]!;
			if (next_edge_to_end[u] !== -2) continue;
			next_edge_to_end[u] = e;
			queue.push(u);
		}
	}

	// How many pairs after each step are still open, and how many steps out of each state have
	// open pairs after them.
	const left = new Int32Array(count);
	const open_out = new Int32Array(state_count);
	let todo = 0;
	for (let e = 0; e < count; e++) {
		if (parent_edge_from_init[from[e]!] === -2) continue;
		const open = out_of[to[e]!]!.length;
		left[e] = open;
		todo += open;
		if (open > 0) open_out[from[e]!]!++;
	}
	const start_open = new Uint8Array(count);
	const starts: number[] = [];
	for (const s of g.init) {
		for (const e of out_of[s]!) {
			if (start_open[e] !== 0) continue;
			start_open[e] = 1;
			starts.push(e);
			todo++;
		}
	}

	const take = (last: number, e: number) => {
		if (last < 0) {
			if (start_open[e] === 0) return;
			start_open[e] = 0;
			todo--;
			return;
		}
		const pair = first[last]! + place[e]!;
		if (taken[pair] !== 0) return;
		taken[pair] = 1;
		todo--;
		const left_after = left[last]! - 1;
		left[last] = left_after;
		if (left_after === 0) open_out[from[last]!] = open_out[from[last]!]! - 1;
	};

	const hi_cursor = new Int32Array(count);
	const any_cursor = new Int32Array(count);
	const pick_hi = (last: number, here: number): number => {
		const out = out_of[here]!;
		const base = first[last]!;
		let i = hi_cursor[last]!;
		while (i < out.length) {
			const e = out[i]!;
			if (left[e]! > 0 && taken[base + place[e]!] === 0) break;
			i++;
		}
		hi_cursor[last] = i;
		return i < out.length ? out[i]! : -1;
	};
	const pick_any = (last: number, here: number): number => {
		const out = out_of[here]!;
		const base = first[last]!;
		let i = any_cursor[last]!;
		while (i < out.length && taken[base + place[out[i]!]!] !== 0) i++;
		any_cursor[last] = i;
		return i < out.length ? out[i]! : -1;
	};
	const choose_after = (last: number): number => {
		const here = to[last]!;
		if (open_out[here]! > 0) {
			const hi = pick_hi(last, here);
			if (hi >= 0) return hi;
		}
		return pick_any(last, here);
	};

	// A fixed-depth vertex BFS from `here` to a nearby step with open pairs after it.
	const stitch_seen = new Uint32Array(state_count);
	const stitch_parent = new Int32Array(state_count);
	let round = 0;
	const stitch = (here: number): number[] | null => {
		round++;
		const line = [here];
		stitch_seen[here] = round;
		stitch_parent[here] = -1;
		let head = 0;
		let depth = 0;
		let budget = stitch_budget;
		while (head < line.length && depth < stitch_depth) {
			const end = line.length;
			for (; head < end; head++) {
				const u = line[head]!;
				const last_depth = depth + 1 >= stitch_depth;
				if (last_depth && open_out[u] === 0) continue;
				for (const p of out_of[u]!) {
					if (budget-- <= 0) return null;
					if (open_out[u]! > 0 && left[p]! > 0) {
						const steps = [p, choose_after(p)];
						for (let v = u; v !== here;) {
							const pe = stitch_parent[v]!;
							steps.unshift(pe);
							v = from[pe]!;
						}
						return steps;
					}
					if (last_depth) continue;
					const w = to[p]!;
					if (stitch_seen[w] === round) continue;
					stitch_seen[w] = round;
					stitch_parent[w] = p;
					line.push(w);
				}
			}
			depth++;
		}
		return null;
	};

	// Edges reachable from the init states, in the breadth-first order a walk's start takes them.
	const edge_order: number[] = [];
	const edge_seen = new Uint8Array(count);
	for (const s of g.init) {
		for (const e of out_of[s]!) {
			if (edge_seen[e] !== 0) continue;
			edge_seen[e] = 1;
			edge_order.push(e);
		}
	}
	for (let i = 0; i < edge_order.length; i++) {
		const p = edge_order[i]!;
		for (const e of out_of[to[p]!]!) {
			if (edge_seen[e] !== 0) continue;
			edge_seen[e] = 1;
			edge_order.push(e);
		}
	}

	const extend = (walk: number[], last: number, here: number): [number, number] => {
		for (;;) {
			if (left[last]! > 0) {
				const e = choose_after(last);
				take(last, e);
				last = e;
				here = to[e]!;
				walk.push(here);
				continue;
			}
			const steps = stitch(here);
			if (steps === null) return [last, here];
			for (const e of steps) {
				take(last, e);
				last = e;
				here = to[e]!;
				walk.push(here);
			}
		}
	};
	const close = (walk: number[], last: number, here: number) => {
		while (next_edge_to_end[here]! >= 0) {
			const e = next_edge_to_end[here]!;
			take(last, e);
			last = e;
			here = to[e]!;
			walk.push(here);
		}
	};

	const result: number[][] = [];
	let start_hi = 0;
	let start_any = 0;
	let order_at = 0;
	while (todo > 0) {
		let first_edge = -1;
		while (start_hi < starts.length) {
			const e = starts[start_hi]!;
			if (start_open[e] !== 0 && left[e]! > 0) {
				first_edge = e;
				break;
			}
			start_hi++;
		}
		if (first_edge >= 0) start_hi++;
		else {
			while (start_any < starts.length) {
				const e = starts[start_any]!;
				if (start_open[e] !== 0) {
					first_edge = e;
					break;
				}
				start_any++;
			}
			if (first_edge >= 0) start_any++;
		}
		if (first_edge >= 0) {
			const walk = [from[first_edge]!];
			take(-1, first_edge);
			let last = first_edge;
			let here = to[first_edge]!;
			walk.push(here);
			[last, here] = extend(walk, last, here);
			close(walk, last, here);
			result.push(walk);
			continue;
		}
		let p = -1;
		while (order_at < edge_order.length) {
			const q = edge_order[order_at]!;
			if (left[q]! > 0) {
				p = q;
				break;
			}
			order_at++;
		}
		if (p < 0) break;
		const path: number[] = [];
		let v = from[p]!;
		while (parent_edge_from_init[v]! >= 0) {
			const pe = parent_edge_from_init[v]!;
			path.push(pe);
			v = from[pe]!;
		}
		path.reverse();
		const walk = [v];
		let last = -1;
		for (const e of path) {
			take(last, e);
			last = e;
			walk.push(to[e]!);
		}
		take(last, p);
		last = p;
		let here = to[p]!;
		walk.push(here);
		[last, here] = extend(walk, last, here);
		close(walk, last, here);
		result.push(walk);
		if (left[p] === 0) order_at++;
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

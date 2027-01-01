/**
 * THE RIGS: a design a browser test drives the real code along, step by step, over every step of
 * its state graph at the rig's sizes (smaller than the model's), comparing what the code shows with
 * the design's state after each one (internal/notes/FORMAL.md). Each is its model's `rig`, in
 * src/models.ts.
 */
import { state_graph, walks, walks_through, type Graph, type State } from './graph.ts';
import { MODELS, type Rig } from './models.ts';

export interface Plan extends Graph {
	readonly walks: number[][];
	readonly bugs: readonly string[];
	/** The constants its graph was drawn at: the rig's sizes, or a planted bug's own. */
	readonly sizes: Readonly<Record<string, string>>;
}

/** `name`'s rig and `today`, its planted bugs, and the ones its rig cannot tell (`unseen`, and those
 *  `today` hides), by name. */
export function rig_of(name: string): {
	rig: Rig;
	today: string[];
	planted: string[];
	unseen: string[];
} {
	const model = MODELS.find((m) => m.name === name);
	if (model?.rig === undefined) throw new Error(`formal: no rig ${name}`);
	return {
		rig: model.rig,
		today: model.today.map((t) => t.bug),
		planted: model.bugs.map((b) => b.name),
		unseen: [...Object.keys(model.rig.unseen), ...Object.keys(model.rig.hidden ?? {})]
	};
}

/** What a rig walks: the graph of its design at its sizes (or `sizes`, for a rig that walks a
 *  second shape too) with the model's `today` planted, and the walks that take every pair of its
 *  steps one right after the other. */
export function rig_plan(name: string, sizes?: Readonly<Record<string, string>>): Plan {
	const { rig, today } = rig_of(name);
	const at = sizes ?? rig.sizes;
	const g = DRAWN.graph(name, at, today);
	return { ...g, walks: walks(g, rig.rests), bugs: today, sizes: at };
}

/** The design without the bug (`today` planted) at some sizes: its graph, each state's key, and
 *  its steps by their states' keys. */
interface Clean {
	readonly g: Graph;
	readonly keys: readonly string[];
	readonly known: ReadonlySet<string>;
	readonly steps: ReadonlySet<string>;
}

/** What a run's plans have drawn so far, kept for the plans after them: the plans of one run's
 *  parts share most of their graphs (a planted bug's graph, the design's at some sizes). */
class Drawn {
	readonly #graphs = new Map<string, Graph>();
	readonly #cleans = new Map<string, Clean>();

	graph(name: string, sizes: Readonly<Record<string, string>>, planted: readonly string[]): Graph {
		const key = JSON.stringify([name, sizes, [...planted].sort()]);
		let g = this.#graphs.get(key);
		if (g === undefined) {
			g = state_graph(name, sizes, [...planted]);
			this.#graphs.set(key, g);
		}
		return g;
	}

	clean(name: string, sizes: Readonly<Record<string, string>>, today: string[]): Clean {
		const key = JSON.stringify([name, sizes, [...today].sort()]);
		let clean = this.#cleans.get(key);
		if (clean === undefined) {
			const g = this.graph(name, sizes, today);
			const keys = g.states.map((s) => JSON.stringify(s));
			clean = {
				g,
				keys,
				known: new Set(keys),
				steps: new Set(g.edges.map(([a, b]) => `${keys[a]}>${keys[b]}`))
			};
			this.#cleans.set(key, clean);
		}
		return clean;
	}
}

const DRAWN = new Drawn();

/** With `bug` planted beside `today`: its graph, a walk to each step it adds (from a state the
 *  design without it shares) on to a rest, and the states it forks at, by key. */
function forked(
	name: string,
	rig: Rig,
	sizes: Readonly<Record<string, string>>,
	planted: string[],
	clean: Clean
): { g: Graph; walks: number[][]; forks: Set<string> } {
	const g = DRAWN.graph(name, sizes, planted);
	const keys = g.states.map((s) => JSON.stringify(s));
	const olds = g.edges.map(([a, b]) => clean.steps.has(`${keys[a]}>${keys[b]}`));
	const old = (e: number) => olds[e]!;
	const forks = new Set<string>();
	const to_new = walks_through(g, old, rig.rests);
	const out = g.edges.flatMap((edge, e) => {
		if (old(e) || !clean.known.has(keys[edge[0]]!)) return [];
		const walk = to_new(e);
		if (walk === null) return [];
		forks.add(keys[edge[0]]!);
		return [walk];
	});
	return { g, walks: out, forks };
}

/** The design without the bug walked through every step it takes from each of `forks`. */
function from_forks(rig: Rig, clean: Clean, forks: ReadonlySet<string>) {
	const to_clean = walks_through(clean.g, () => true, rig.rests);
	const out = clean.g.edges.flatMap((edge, e) => {
		if (!forks.has(clean.keys[edge[0]]!)) return [];
		const walk = to_clean(e);
		return walk === null ? [] : [walk];
	});
	return trim(clean.g, out);
}

/** The planted bugs a rig must tell apart: neither in `today` nor `unseen`. */
function told(name: string): string[] {
	const { today, planted, unseen } = rig_of(name);
	return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
}

/**
 * Where a rig looks for `bug`: the graph of the design with it planted beside `today`, and a walk
 * to each step of it the design without it never takes (from a state the two share), on to a rest.
 * The code walked along the design so far, so a rig that tells the bug tells it on one of these.
 */
export function rig_bug_plan(name: string, bug: string): Plan {
	const { rig, today } = rig_of(name);
	const sizes = { ...rig.sizes, ...rig.bug_sizes?.[bug] };
	const planted = [...today, bug];
	const f = forked(name, rig, sizes, planted, DRAWN.clean(name, sizes, today));
	return { ...trim(f.g, f.walks), bugs: planted, sizes };
}

/**
 * The design without the bugs, at each planted bug's sizes, walked through every step it takes
 * from each state where a bug (one the rig must tell; `bugs`, a part of them) adds one: one plan
 * per sizes, each step out of a fork walked once however many bugs fork there. The code must take
 * these as the design does, so a bug the code has is seen at the bugs' sizes too, not only told
 * apart.
 */
export function rig_clean_plans(name: string, bugs: readonly string[] = told(name)): Plan[] {
	const { rig, today } = rig_of(name);
	const tells = told(name);
	const not_told = bugs.filter((b) => !tells.includes(b));
	if (not_told.length > 0)
		throw new Error(`formal: ${name}'s rig tells no planted bug ${not_told.join(', ')}`);
	const by_sizes = new Map<string, { sizes: Record<string, string>; bugs: string[] }>();
	for (const bug of bugs) {
		const sizes = { ...rig.sizes, ...rig.bug_sizes?.[bug] };
		const key = JSON.stringify(sizes);
		const group = by_sizes.get(key) ?? { sizes, bugs: [] };
		group.bugs.push(bug);
		by_sizes.set(key, group);
	}
	return [...by_sizes.values()].map(({ sizes, bugs }) => {
		const clean = DRAWN.clean(name, sizes, today);
		const forks = new Set<string>();
		for (const bug of bugs)
			for (const k of forked(name, rig, sizes, [...today, bug], clean).forks) forks.add(k);
		return { ...from_forks(rig, clean, forks), bugs: today, sizes };
	});
}

/** Part `<i>/<n>` of a run, checked. */
function part_of(part: string): [i: number, n: number] {
	const [i, n] = part.split('/').map(Number) as [number, number];
	if (!Number.isInteger(i) || !Number.isInteger(n) || i < 1 || i > n)
		throw new Error(`formal: ${part} is no part of a run (<i>/<n>, 1 <= i <= n)`);
	return [i, n];
}

/*
 * A long rig's forks run in parts (e2e.yml's `formal-rig`, `OGYGIA_FORMAL_RIG_SHARD`), the parts
 * together taking each walk. Where the time goes decides the cut: a rig whose parts spend it
 * drawing the planted bugs' graphs takes a share of the bugs (`told_in_part`), so each part draws
 * only its own; one whose parts spend it walking, where one bug's forks can be most of the walks,
 * takes a share of the walks (`in_part`).
 */

/** The planted bugs whose forks part `<i>/<n>` walks: every `n`th of those `name`'s rig tells. */
export function told_in_part(name: string, part: string): string[] {
	const [i, n] = part_of(part);
	return told(name).filter((_, j) => j % n === i - 1);
}

/** `plans` cut to part `<i>/<n>`: every `n`th of their walks, counted across them all (each walk
 *  starts from the design's start). */
export function in_part<P extends { readonly walks: number[][] }>(
	plans: readonly P[],
	part: string
): P[] {
	const [i, n] = part_of(part);
	let at = 0;
	return plans
		.map((plan) => ({ ...plan, walks: plan.walks.filter(() => at++ % n === i - 1) }))
		.filter((plan) => plan.walks.length > 0);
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

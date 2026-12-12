/**
 * THE WORLD RIG (internal/notes/FORMAL.md, "Rigs"): a real `world.keyed<string>()` driven along
 * every step of the design World (internal/formal/designs/World.tla). The lines it walks: `stamp()`,
 * `bump()`, `bump(keys)` (a key moved again, keys folded into the floor), `fresh(stamp, keys)` and
 * `fresh(stamp)`. It walks no `world()` made without keys (the same world, asked with no keys, is
 * walked), no watcher (`watch_world`, which flights uses), and no keys handed as anything but an
 * array.
 *
 * The code remembers `KEYS_KEPT` keys, and the design `KeysKept`: each key of the design is
 * `KEYS_KEPT / KeysKept` real keys, always bumped and asked about together, in the design's order,
 * so the code folds whole groups exactly where the design folds a key. Each walk has a world of its
 * own. After each step it compares `stamp()` with the design's `at`, and the answer of
 * `fresh(s, keys)` for every stamp up to one past the newest the design can reach and every set of
 * the design's keys, and of `fresh(s)`, with the design's `ans` and `whole_ans`. A bump of no keys
 * is a step of the design that changes nothing, so its graph leaves it out: the rig takes one after
 * every step and compares again.
 */
import { KEYS_KEPT, world, type World } from '../src/world.ts';
import { walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

export const NAME = 'World';

type Move = { at: number; all: boolean; keys: number[] };
type S = {
	at: number;
	hist: Move[];
	ans: Record<string, number[][]>;
	whole_ans: number[];
};
type Sized = Plan & { sizes: Readonly<Record<string, string>> };

const names_of = (set: string): number[] => (set.match(/\d+/g) ?? []).map(Number);

function subsets(keys: readonly number[]): number[][] {
	const out: number[][] = [[]];
	for (const k of keys) {
		const n = out.length;
		for (let i = 0; i < n; i++) out.push([...out[i]!, k]);
	}
	return out.map((s) => s.sort((a, b) => a - b));
}

const same = (a: readonly number[], b: readonly number[]): boolean =>
	a.length === b.length && a.every((x, i) => x === b[i]);

export const describe_step = (a: State, b: State): string => {
	const s = a as unknown as S;
	const t = b as unknown as S;
	if (t.hist.length === s.hist.length) return 'bump([])';
	const m = t.hist[t.hist.length - 1]!;
	return m.all ? 'bump()' : `bump([${m.keys.join(', ')}])`;
};

/** Walks `path` of `plan` on a world of its own; what differed, or null. */
function walk(plan: Sized, path: number[]): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as S);
	const kept = Number(plan.sizes.KeysKept);
	const group = KEYS_KEPT / kept;
	if (!Number.isInteger(group)) return `KeysKept ${kept} does not divide KEYS_KEPT ${KEYS_KEPT}`;
	const keys = names_of(plan.sizes.Keys!).sort((a, b) => a - b);
	const asks = subsets(keys);
	const made = new Map<string, string[]>();
	const real = (ks: readonly number[]): string[] => {
		const sorted = [...ks].sort((a, b) => a - b);
		const at = sorted.join(',');
		let out = made.get(at);
		if (out === undefined) {
			out = sorted.flatMap((k) => Array.from({ length: group }, (_, i) => `${k}:${i}`));
			made.set(at, out);
		}
		return out;
	};
	const w: World<string> = world.keyed<string>();
	const check = (t: S): string | null => {
		if (w.stamp() !== t.at) return `stamp() is ${w.stamp()} in the code, ${t.at} in the design`;
		for (const [at, sets] of Object.entries(t.ans)) {
			const s = Number(at);
			for (const ks of asks) {
				const want = sets.some((x) =>
					same(
						[...x].sort((a, b) => a - b),
						ks
					)
				);
				const got = w.fresh(s, real(ks));
				if (got !== want)
					return `fresh(${s}, [${ks.join(', ')}]) is ${got} in the code, ${want} in the design`;
			}
			const want = t.whole_ans.includes(s);
			const got = w.fresh(s);
			if (got !== want) return `fresh(${s}) is ${got} in the code, ${want} in the design`;
		}
		return null;
	};
	const start = check(states[0]!);
	if (start !== null) return `as it starts: ${start}`;
	for (let i = 1; i < states.length; i++) {
		const s = states[i - 1]!;
		const t = states[i]!;
		if (t.hist.length === s.hist.length) w.bump([]);
		else {
			const m = t.hist[t.hist.length - 1]!;
			if (m.all) w.bump();
			else w.bump(real(m.keys));
		}
		const d = check(t);
		if (d !== null) return `step ${i} (${describe_step(s, t)}): ${d}`;
		w.bump([]);
		const again = check(t);
		if (again !== null) return `step ${i} (${describe_step(s, t)}), then bump([]): ${again}`;
	}
	return null;
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export function walks(plan: Plan, stop_at_first: boolean): Promise<string[]> {
	return Promise.resolve(
		walk_all(NAME, plan, (path) => walk(plan as Sized, path), describe_step, stop_at_first)
	);
}

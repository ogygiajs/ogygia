/**
 * THE REGISTRY RIGS (internal/notes/FORMAL.md, "Rigs"): a real `registry()` driven along every step
 * of the design Registry, and a real `registry.keyed()` along every step of KeyedRegistry
 * (internal/formal/designs/). The lines they walk: `add(entry, owner)` and the removal it gives
 * back, iteration (`for ... of`, one `next()` a step), `snapshot()` and a walk of the array it
 * gives, `size`; `set(key, value, owner)` and its removal, `get`, `has`, `entries()`, `values()`,
 * `size`; and the owners' `close()`. The owners are real `scope()`s. Definer calls (`defineRun`,
 * `defining`) are not walked.
 *
 * Each walk has a registry and owners of its own. Each entry is an object naming its add (or its
 * set), so what the code gives names the design's. After each step it compares, with the design's
 * state: what a fresh walk of the registry gives and its `size` (each held add, in add order), and
 * what `snapshot()` holds (the array it keeps, or the entries now once an add or removal changed
 * them: taking it there keeps the same array the design's next snapshot is held to); for
 * a step of a walk, what the iterator gave or that it is done; for a snapshot, the array's entries
 * and whether it is the very array the snapshot before it gave; for the keyed registry, what each
 * key's `get` and `has` give, the order `entries()` and `values()` give, and `size`.
 */
import { registry, scope, type Scope } from '../src/index.ts';
import { walk_all, type Plan, type State } from './formal-rig.ts';

export { rig_bug_plan, rig_clean_plans, rig_plan, told, type Plan } from './formal-rig.ts';

type Add = { o: number; held: boolean; removed: boolean };
type Walk = { kind: string; list: number[]; pos: number; last: number; same: boolean };
type R = { open: boolean[]; adds: Add[]; walk: Walk; cached: number[]; changed: boolean };
type Def = { o: number; k: number; removed: boolean; refused: boolean };
type K = { open: boolean[]; sets: Def[]; kv: number[]; korder: number[] };

type Entry = { readonly id: number };

type Step =
	| { kind: 'add'; o: number }
	| { kind: 'remove'; i: number }
	| { kind: 'end'; o: number }
	| { kind: 'walk' | 'next' | 'done' | 'snap' | 'snap_next' | 'snap_done' };

function registry_step(s: R, t: R): Step {
	if (t.adds.length > s.adds.length) return { kind: 'add', o: t.adds.at(-1)!.o };
	const removed = t.adds.findIndex((a, i) => a.removed && !s.adds[i]!.removed);
	if (removed >= 0) return { kind: 'remove', i: removed + 1 };
	const ended = t.open.findIndex((o, i) => !o && s.open[i]);
	if (ended >= 0) return { kind: 'end', o: ended + 1 };
	const a = s.walk.kind;
	const b = t.walk.kind;
	if (a === 'none') return { kind: b === 'live' ? 'walk' : 'snap' };
	if (a === 'live') return { kind: b === 'live' ? 'next' : 'done' };
	return { kind: b === 'snap' ? 'snap_next' : 'snap_done' };
}

function keyed_step(s: K, t: K): Step {
	if (t.sets.length > s.sets.length) return { kind: 'add', o: t.sets.at(-1)!.o };
	const removed = t.sets.findIndex((d, i) => d.removed && !s.sets[i]!.removed);
	if (removed >= 0) return { kind: 'remove', i: removed + 1 };
	const ended = t.open.findIndex((o, i) => !o && s.open[i]);
	return { kind: 'end', o: ended + 1 };
}

const STEP_SAID: Readonly<Record<string, string>> = {
	walk: 'a walk begins',
	next: 'the walk gives its next entry',
	done: 'the walk ends',
	snap: 'snapshot()',
	snap_next: 'the walk of the snapshot gives its next entry',
	snap_done: 'the walk of the snapshot ends'
};

function said(step: Step, t: State, keyed: boolean): string {
	switch (step.kind) {
		case 'add': {
			if (!keyed) return `add(entry ${(t.adds as Add[]).length}, owner ${step.o})`;
			const d = (t.sets as Def[]).at(-1)!;
			return `set(key ${d.k}, definition ${(t.sets as Def[]).length}, owner ${step.o})`;
		}
		case 'remove':
			return `the removal of ${keyed ? 'set' : 'add'} ${step.i} runs`;
		case 'end':
			return `owner ${step.o} ends`;
		default:
			return STEP_SAID[step.kind]!;
	}
}

const ids = (xs: Iterable<Entry>): string => [...xs].map((x) => x.id).join(', ');

/** Walks `path` of a Registry plan on a registry of its own; what differed, or null. */
function walk_registry(plan: Plan, path: number[]): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as R);
	const owners: Scope[] = states[0]!.open.map(() => scope());
	const reg = registry<Entry>();
	const removals: Array<() => void> = [];
	let it: Iterator<Entry> | null = null;
	let snap: readonly Entry[] | null = null;
	let before: readonly Entry[] | null = null;
	const check = (t: R): string | null => {
		const held = t.adds.flatMap((a, i) => (a.held ? [i + 1] : [])).join(', ');
		if (ids(reg) !== held) return `a walk gives [${ids(reg)}] in the code, [${held}] in the design`;
		const n = t.adds.filter((a) => a.held).length;
		if (reg.size !== n) return `size is ${reg.size} in the code, ${n} in the design`;
		const kept = t.changed ? held : t.cached.join(', ');
		const now = ids(reg.snapshot());
		if (now !== kept) return `snapshot() holds [${now}] in the code, [${kept}] in the design`;
		return null;
	};
	const start = check(states[0]!);
	if (start !== null) return `as it starts: ${start}`;
	for (let i = 1; i < states.length; i++) {
		const s = states[i - 1]!;
		const t = states[i]!;
		const step = registry_step(s, t);
		const at = `step ${i} (${said(step, t as unknown as State, false)})`;
		switch (step.kind) {
			case 'add':
				removals.push(reg.add({ id: t.adds.length }, owners[step.o - 1]!));
				break;
			case 'remove':
				removals[step.i - 1]!();
				break;
			case 'end':
				owners[step.o - 1]!.close();
				break;
			case 'walk':
				it = reg[Symbol.iterator]();
				break;
			case 'next': {
				const r = it!.next();
				if (r.done)
					return `${at}: the walk is done in the code, it gives ${t.walk.last} in the design`;
				if (r.value.id !== t.walk.last)
					return `${at}: the walk gives ${r.value.id} in the code, ${t.walk.last} in the design`;
				break;
			}
			case 'done': {
				const r = it!.next();
				if (!r.done)
					return `${at}: the walk gives ${r.value.id} in the code, it is done in the design`;
				it = null;
				break;
			}
			case 'snap': {
				before = snap;
				snap = reg.snapshot();
				const want = t.walk.list.join(', ');
				if (ids(snap) !== want)
					return `${at}: the snapshot holds [${ids(snap)}] in the code, [${want}] in the design`;
				const same = before !== null && before === snap;
				if (same !== t.walk.same)
					return `${at}: the snapshot is ${same ? '' : 'not '}the array before it in the code, ${t.walk.same ? '' : 'not '}in the design`;
				break;
			}
			case 'snap_next': {
				const got = snap![t.walk.pos - 1]?.id;
				if (got !== t.walk.last)
					return `${at}: the snapshot's next entry is ${got} in the code, the design gives ${t.walk.last}`;
				break;
			}
			default:
				if (snap!.length !== s.walk.pos)
					return `${at}: the snapshot holds ${snap!.length} entries in the code, the design walked ${s.walk.pos}`;
		}
		const d = check(t);
		if (d !== null) return `${at}: ${d}`;
	}
	return null;
}

/** Walks `path` of a KeyedRegistry plan on a keyed registry of its own; what differed, or null. */
function walk_keyed(plan: Plan, path: number[]): string | null {
	const states = path.map((i) => plan.states[i]! as unknown as K);
	const owners: Scope[] = states[0]!.open.map(() => scope());
	const reg = registry.keyed<number, Entry>();
	const removals: Array<() => void> = [];
	const check = (t: K): string | null => {
		for (let k = 1; k <= t.kv.length; k++) {
			const want = t.kv[k - 1]!;
			const got = reg.get(k)?.id ?? 0;
			if (got !== want) return `key ${k} holds ${got} in the code, ${want} in the design`;
			if (reg.has(k) !== (want !== 0))
				return `has(${k}) is ${reg.has(k)} in the code, ${want !== 0} in the design`;
		}
		const keys = [...reg.entries()].map(([k]) => k).join(', ');
		if (keys !== t.korder.join(', '))
			return `entries() gives keys [${keys}] in the code, [${t.korder.join(', ')}] in the design`;
		const values = ids(reg.values());
		const want = t.korder.map((k) => t.kv[k - 1]).join(', ');
		if (values !== want) return `values() gives [${values}] in the code, [${want}] in the design`;
		if (reg.size !== t.korder.length)
			return `size is ${reg.size} in the code, ${t.korder.length} in the design`;
		return null;
	};
	const start = check(states[0]!);
	if (start !== null) return `as it starts: ${start}`;
	for (let i = 1; i < states.length; i++) {
		const s = states[i - 1]!;
		const t = states[i]!;
		const step = keyed_step(s, t);
		if (step.kind === 'add') {
			const d = t.sets.at(-1)!;
			removals.push(reg.set(d.k, { id: t.sets.length }, owners[step.o - 1]!));
		} else if (step.kind === 'remove') removals[step.i - 1]!();
		else if (step.kind === 'end') owners[step.o - 1]!.close();
		const d = check(t);
		if (d !== null) return `step ${i} (${said(step, t as unknown as State, true)}): ${d}`;
	}
	return null;
}

export const describe_step =
	(name: string) =>
	(a: State, b: State): string =>
		name === 'KeyedRegistry'
			? said(keyed_step(a as unknown as K, b as unknown as K), b, true)
			: said(registry_step(a as unknown as R, b as unknown as R), b, false);

/** Walks every one of `plan`'s walks of the design `name`; what differed, each with its walk. */
export function walks(name: string, plan: Plan, stop_at_first: boolean): Promise<string[]> {
	const walk = name === 'KeyedRegistry' ? walk_keyed : walk_registry;
	return Promise.resolve(
		walk_all(name, plan, (path) => walk(plan, path), describe_step(name), stop_at_first)
	);
}

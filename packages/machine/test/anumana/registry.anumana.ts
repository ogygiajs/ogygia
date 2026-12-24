/**
 * Registry (internal/formal/designs/Registry.tla, promises/RegistryPromise.tla) on the real
 * `registry()`, its owners real scopes: adds, removals and owners' ends, in every order with a walk
 * of the registry's own iterator, one entry a step, and a walk of a snapshot.
 */
import { always, can, model, notChecked, pick, reaches, state } from 'anumana';
import { registry, type Registry } from '../../src/registry.ts';
import { scope, type Scope } from '../../src/scope.ts';

const OWNERS = [0, 1] as const;
const MAX_ADDS = 3;

interface Add {
	owner: number;
	removed: boolean;
}

interface Walk {
	kind: 'none' | 'live' | 'snap';
	/** The add the walk gave last (0: none yet). */
	last: number;
	/** For a snapshot: what it held when taken, and how far the walk is through it. */
	list: number[];
	pos: number;
}

/** The real registry, two owners, and what each walk gave. */
class RegistryWorld {
	#registry: Registry<number> = registry<number>();
	#owners: Scope[] = [scope(), scope()];
	#removals: (() => void)[] = [];
	#live: Iterator<number> | null = null;
	#snap: readonly number[] | null = null;
	#last_snap: readonly number[] | null = null;
	seen = state({
		open: [true, true],
		adds: [] as Add[],
		/** The adds the registry holds, by a fresh walk, in the order it gives them. */
		held: [] as number[],
		/** What it holds changed since the last snapshot. */
		changed: true,
		/** What the last snapshot held: two paths to one state differ in it when the registry's kept copy does. */
		snapped: [] as number[],
		walk: { kind: 'none', last: 0, list: [], pos: 0 } as Walk,
		out_of_order: false,
		gave_removed: false,
		snapshot_stale: false,
		cut_short: false,
		copied_again: false
	});

	add(): void {
		const o = pick(...OWNERS);
		if (this.seen.adds.length >= MAX_ADDS) return;
		this.seen.adds.push({ owner: o, removed: false });
		this.#removals.push(this.#registry.add(this.seen.adds.length, this.#owners[o]!));
		this.#sync();
	}

	remove(): void {
		const i = pick(1, 2, 3);
		const add = this.seen.adds[i - 1];
		if (add === undefined || add.removed) return;
		add.removed = true;
		this.#removals[i - 1]!();
		this.#sync();
	}

	end(): void {
		const o = pick(...OWNERS);
		if (!this.seen.open[o]) return;
		this.seen.open[o] = false;
		this.#owners[o]!.close();
		this.#sync();
	}

	walk_starts(): void {
		if (this.seen.walk.kind !== 'none') return;
		this.#live = this.#registry[Symbol.iterator]();
		this.seen.walk = { kind: 'live', last: 0, list: [], pos: 0 };
	}

	walk_steps(): void {
		if (this.seen.walk.kind !== 'live') return;
		const next = this.#live!.next();
		if (next.done === true) {
			this.seen.walk = { kind: 'none', last: 0, list: [], pos: 0 };
			return;
		}
		if (next.value <= this.seen.walk.last) this.seen.out_of_order = true;
		if (!this.#promised().includes(next.value)) this.seen.gave_removed = true;
		this.seen.walk.last = next.value;
	}

	snapshot(): void {
		if (this.seen.walk.kind !== 'none') return;
		const snap = this.#registry.snapshot();
		if (!this.seen.changed && snap !== this.#last_snap) this.seen.copied_again = true;
		if (snap.join() !== this.#promised().join()) this.seen.snapshot_stale = true;
		this.#snap = snap;
		this.#last_snap = snap;
		this.seen.changed = false;
		this.seen.snapped = [...snap];
		this.seen.walk = { kind: 'snap', last: 0, list: [...snap], pos: 0 };
	}

	snapshot_steps(): void {
		const walk = this.seen.walk;
		if (walk.kind !== 'snap') return;
		if (walk.pos === walk.list.length) {
			this.seen.walk = { kind: 'none', last: 0, list: [], pos: 0 };
			return;
		}
		if (this.#snap![walk.pos] !== walk.list[walk.pos]) this.seen.cut_short = true;
		walk.last = walk.list[walk.pos]!;
		walk.pos++;
	}

	held_while_open(): boolean {
		return [...this.seen.held].sort(ascending).join() === this.#promised().join();
	}

	in_add_order(): boolean {
		return !this.seen.out_of_order;
	}

	walk_safe(): boolean {
		return !this.seen.gave_removed;
	}

	snapshot_now(): boolean {
		return !this.seen.snapshot_stale;
	}

	not_cut_short(): boolean {
		return !this.seen.cut_short;
	}

	copies_nothing(): boolean {
		return !this.seen.copied_again;
	}

	removed_during_walk(): boolean {
		const walk = this.seen.walk;
		return walk.kind === 'snap' && walk.list.some(this.#is_removed.bind(this));
	}

	/** What the docs promise is held: the adds whose owner is open and whose removal has not run. */
	#promised(): number[] {
		return this.seen.adds.flatMap(this.#if_promised.bind(this));
	}

	#if_promised(add: Add, i: number): number[] {
		return this.seen.open[add.owner] && !add.removed ? [i + 1] : [];
	}

	#is_removed(id: number): boolean {
		return this.seen.adds[id - 1]!.removed;
	}

	#sync(): void {
		const held = [...this.#registry];
		if (held.join() !== this.seen.held.join()) this.seen.changed = true;
		this.seen.held = held;
	}
}

function ascending(a: number, b: number): number {
	return a - b;
}

function setup(): void {
	const w = new RegistryWorld();
	can('an entry is added', w.add.bind(w));
	can('an add’s removal runs', w.remove.bind(w));
	can('an owner ends', w.end.bind(w));
	can('a walk of the registry starts', w.walk_starts.bind(w));
	can('the walk takes its next entry', w.walk_steps.bind(w));
	can('a snapshot is taken and its walk starts', w.snapshot.bind(w));
	can('the walk of the snapshot takes its next entry', w.snapshot_steps.bind(w));
	always(
		'an entry is held exactly while its owner is open and it is not removed',
		w.held_while_open.bind(w)
	);
	always('a walk gives entries in add order', w.in_add_order.bind(w));
	always('a walk never gives an entry removed before it reached it', w.walk_safe.bind(w));
	always('a snapshot holds what is held, the removals before it made', w.snapshot_now.bind(w));
	always('a walk of a snapshot is not cut short by removals during it', w.not_cut_short.bind(w));
	always(
		'a snapshot with nothing changed since the last is the same array',
		w.copies_nothing.bind(w)
	);
	reaches('an entry is removed while a snapshot of it is walked', w.removed_during_walk.bind(w));
	notChecked(
		'the keyed registry (KeyedRegistry)',
		`more than ${MAX_ADDS} adds, or two walks at once`,
		'the same value added twice'
	);
}

model('registry', { steps: 8 }, setup);

/**
 * KeyedRegistry (internal/formal/designs/KeyedRegistry.tla, promises/RegistryPromise.tla) on the
 * real `registry.keyed()`, its owners real scopes: sets under two keys, the removals they return
 * and the owners' ends, in every order. A set's value is its number, so the registry's answer
 * names the set it holds.
 */
import { always, can, model, notChecked, pick, state } from 'anumana';
import { registry, type KeyedRegistry } from '../../src/registry.ts';
import { scope, type Scope } from '../../src/scope.ts';

const KEYS = ['a', 'b'] as const;
const OWNERS = [0, 1] as const;
const MAX_SETS = 3;

type Key = (typeof KEYS)[number];

interface Set {
	k: Key;
	owner: number;
	removed: boolean;
	/** Made with an ended owner. */
	refused: boolean;
}

/** The real keyed registry, two owners, and the sets made on it. */
class KeyedWorld {
	#registry: KeyedRegistry<Key, number> = registry.keyed<Key, number>();
	#owners: Scope[] = [scope(), scope()];
	#removals: (() => void)[] = [];
	seen = state({
		open: [true, true],
		sets: [] as Set[]
	});

	set(): void {
		if (this.seen.sets.length >= MAX_SETS) return;
		const k = pick(...KEYS);
		const o = pick(...OWNERS);
		this.seen.sets.push({ k, owner: o, removed: false, refused: !this.seen.open[o] });
		this.#removals.push(this.#registry.set(k, this.seen.sets.length, this.#owners[o]!));
	}

	remove(): void {
		const left = this.seen.sets.flatMap(KeyedWorld.#if_not_removed);
		if (left.length === 0) return;
		const i = pick(...(left as [number, ...number[]]));
		this.seen.sets[i]!.removed = true;
		this.#removals[i]!();
	}

	end(): void {
		const open = OWNERS.filter(this.#is_open.bind(this));
		if (open.length === 0) return;
		const o = pick(...(open as [number, ...number[]]));
		this.seen.open[o] = false;
		this.#owners[o]!.close();
	}

	/** What the registry gives, by key, and the keys in the order its entries walk. */
	view(): { held: Record<string, number | null>; order: string[] } {
		const held: Record<string, number | null> = {};
		for (const k of KEYS) held[k] = this.#registry.get(k) ?? null;
		return { held, order: [...this.#registry.entries()].map(KeyedWorld.#key_of) };
	}

	key_holds(): boolean {
		return KEYS.every(this.#holds_newest_live.bind(this));
	}

	last_set_order(): boolean {
		const promised = KEYS.filter(this.#is_held.bind(this)).toSorted(this.#by_set.bind(this));
		const walked = [...this.#registry.entries()].map(KeyedWorld.#key_of);
		const values = [...this.#registry.values()];
		return (
			walked.join() === promised.join() &&
			values.join() === promised.map(this.#live_set.bind(this)).join() &&
			this.#registry.size === promised.length
		);
	}

	/** The set the docs promise `k` holds: its newest not refused, while that set's owner is open
	 *  and its removal has not run (0: none). */
	#live_set(k: Key): number {
		for (let j = this.seen.sets.length; j >= 1; j--) {
			const s = this.seen.sets[j - 1]!;
			if (s.k !== k || s.refused) continue;
			return this.seen.open[s.owner] && !s.removed ? j : 0;
		}
		return 0;
	}

	#holds_newest_live(k: Key): boolean {
		const want = this.#live_set(k);
		return (this.#registry.get(k) ?? 0) === want && this.#registry.has(k) === (want !== 0);
	}

	#is_held(k: Key): boolean {
		return this.#live_set(k) !== 0;
	}

	#by_set(a: Key, b: Key): number {
		return this.#live_set(a) - this.#live_set(b);
	}

	#is_open(o: number): boolean {
		return this.seen.open[o]!;
	}

	static #if_not_removed(this: void, s: Set, i: number): number[] {
		return s.removed ? [] : [i];
	}

	static #key_of(this: void, entry: [Key, number]): string {
		return entry[0];
	}
}

function setup(): void {
	const w = new KeyedWorld();
	state(w.view.bind(w), 'registry');
	can('a key is set', w.set.bind(w));
	can('a set’s removal runs', w.remove.bind(w));
	can('an owner ends', w.end.bind(w));
	always(
		'a key holds its newest set, while that set’s owner is open and it is not removed',
		w.key_holds.bind(w)
	);
	always('the entries walk in the order their keys were last set', w.last_set_order.bind(w));
	notChecked(
		`more than ${MAX_SETS} sets, two keys or two owners`,
		'a walk of the entries while a key is set or removed'
	);
}

model('keyed registry', { steps: 7 }, setup);

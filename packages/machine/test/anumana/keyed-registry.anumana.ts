/**
 * KeyedRegistry (the JSDoc of src/registry.ts: `registry.keyed`) on the real code, its owners real
 * scopes. A set holds its value under its key while its owner is open, replacing what the key
 * held, and moves the key to the back of the order; a set with an ended owner is refused, and the
 * key keeps what it held. A removal or an owner's end lets a key go only while the key still holds
 * what that set made.
 */
import { any, defineModel, defineSpec, ref, type Fresh, type Ref } from 'anumana';
import { registry, type KeyedRegistry } from '../../src/registry.ts';
import { scope, type Scope } from '../../src/scope.ts';

type Key = 'a' | 'b';
type O = 'o0' | 'o1';

interface Held {
	k: Key;
	v: string;
	o: O;
	/** The set that made it: its removal is `ref('removal', j)`. */
	j: number;
}

interface S {
	open: Record<O, boolean>;
	sets: number;
	/** What each key holds, in the order the keys were last set. */
	held: Held[];
}

/** The registry, and the two owners its sets name: a set takes an owner by name. */
class Keyed {
	#registry: KeyedRegistry<Key, string> = registry.keyed<Key, string>();
	#owners: Record<O, Scope> = { o0: scope(), o1: scope() };

	get size(): number {
		return this.#registry.size;
	}

	set(key: Key, value: string, owner: O): () => void {
		return this.#registry.set(key, value, this.#owners[owner]);
	}

	get(key: Key): string | undefined {
		return this.#registry.get(key);
	}

	has(key: Key): boolean {
		return this.#registry.has(key);
	}

	/** The registry's iterator, read whole. */
	entries(): [Key, string][] {
		return [...this.#registry.entries()];
	}

	/** The registry's iterator, read whole. */
	values(): string[] {
		return [...this.#registry.values()];
	}

	/** An owner ends. */
	end(owner: O): void {
		this.#owners[owner].close();
	}

	/** A set's removal runs. */
	remove(removal: () => void): void {
		removal();
	}

	static make(this: void): Keyed {
		return new Keyed();
	}
}

const holds = (s: S, k: Key): Held | undefined => s.held.find((h) => h.k === k);

const spec = defineSpec({
	of: Keyed.make,
	state: { open: { o0: true, o1: true }, sets: 0, held: [] } as S,
	actions: {
		/** "Holds `value` under `key` while `owner` is open, replacing what the key held." "Setting
		 *  with an ended owner is refused." */
		set(s: S, key: Key, value: Fresh, owner: O) {
			const j = ++s.sets;
			if (!s.open[owner]) return any;
			s.held = [...s.held.filter((h) => h.k !== key), { k: key, v: value, o: owner, j }];
			return ref('removal', j);
		},
		/** A set's removal: the key goes only while it holds what that set made. */
		remove(s: S, removal: Ref<'removal'>) {
			s.held = s.held.filter((h) => h.j !== removal.key);
		},
		/** "Another owner's end never takes a definition it does not hold." */
		end(s: S, owner: O) {
			s.open[owner] = false;
			s.held = s.held.filter((h) => h.o !== owner);
		},
		get: (s: S, key: Key) => holds(s, key)?.v,
		has: (s: S, key: Key) => holds(s, key) !== undefined,
		/** "The definitions, in the order they were last set." */
		entries: (s: S) => s.held.map((h): [Key, string] => [h.k, h.v]),
		/** "The values, in the same order." */
		values: (s: S) => s.held.map((h) => h.v),
		size: (s: S) => s.held.length
	}
});

export default defineModel({
	spec,
	create: Keyed.make,
	limits: { steps: 7, each: { set: 3 } }
});

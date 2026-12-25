/**
 * Registry: the promise of `registry()` in packages/machine/src/registry.ts, on anumana v7 §16-§28.
 * Replaces designs/Registry.tla, promises/RegistryPromise.tla (its Registry half) and the
 * formal-registry rig. KeyedRegistry.anumana.ts extends `registryBase` for `registry.keyed()` (same
 * file, same unit, §22).
 *
 * The promise (registry.ts's JSDoc and RegistryPromise.tla):
 * - an entry is held exactly while its owner is open and its removal has not run; an add with an
 *   owner already ended holds nothing, and its removal does nothing;
 * - a walk gives the entries in add order, and never one removed before the walk reached it;
 * - a snapshot is the entries now; it stays the same array until the next add or removal (nothing
 *   copied when nothing changed), and a walk of it is not cut short by a removal during the walk.
 *
 * Owners are real `Life`s from scope.ts: code, not world. The spec never hears their close; it reads
 * `owner.closed` (§24.4). An owner's close is a removal for the snapshot (it runs each entry's own
 * cleanup), which the spec sees as the live count going down.
 *
 * §26/§27:
 * - relative imports are the code; `.spec(registry, …)` takes the value. `registry.keyed` is a
 *   static member of that function: the spec returns `Object.assign(fn, { keyed })` (§26.10 item 7);
 * - values (§26): `snapshot()` returns a plain array. "The same spec value means the same code
 *   value" catches snap_always_copies (a copy where the spec returns its kept array) and snap_stale
 *   (the old array where the spec made a new one);
 * - a refused add or set returns ONE spec function, as the code returns its one shared `noop` (two
 *   refusals in a run would otherwise pair two spec values with one code value). It is made once
 *   per run, in `registrySpec`;
 * - §27 callers: each owner of an entry is a script: the add, a pause, its removal;
 * - depth (§26.5): these steps are sync, so a run is its caller steps.
 *
 * Held: this file runs only once anumana ships its v7 builder (see vitest.config.ts).
 */
import { caller, model, rule, search } from 'anumana';
import { registry, type KeyedRegistry, type Registry } from '../../../src/registry.ts';
import { Life } from '../../../src/scope.ts';

/** One set of a key, as the spec holds it: a later set under the key is another `Def`. */
class Def<K, V> {
	key: K;
	value: V;
	owner: Life;
	removed = false;

	constructor(key: K, value: V, owner: Life) {
		this.key = key;
		this.value = value;
		this.owner = owner;
	}

	/** Its owner is open and its removal has not run. */
	get live(): boolean {
		return !this.removed && !this.owner.closed;
	}
}

/** The spec of `registry.keyed()` (KeyedRegistry.anumana.ts holds its scenarios). */
class KeyedSpec<K, V> implements KeyedRegistry<K, V> {
	/** What a refused set returns: one function per run, as registry.ts's shared `noop`. */
	#refused: () => void;
	/** Each key's newest set, in the order last set (a replaced one is gone). */
	#defs: Def<K, V>[] = [];

	constructor(refused: () => void) {
		this.#refused = refused;
	}

	#held(): Def<K, V>[] {
		return this.#defs.filter((d) => d.live);
	}

	#of(key: K): Def<K, V> | undefined {
		return this.#held().find((d) => d.key === key);
	}

	/** The old set of the key goes, and the key moves to the back; the removal is only its own. */
	set(key: K, value: V, owner: Life): () => void {
		if (owner.closed) return this.#refused;
		const d = new Def(key, value, owner);
		this.#defs = [...this.#defs.filter((x) => x.key !== key), d];
		return () => {
			d.removed = true;
		};
	}

	get(key: K): V | undefined {
		return this.#of(key)?.value;
	}

	has(key: K): boolean {
		return this.#of(key) !== undefined;
	}

	get size(): number {
		return this.#held().length;
	}

	entries(): IterableIterator<[K, V]> {
		return this.#held()
			.map((d): [K, V] => [d.key, d.value])
			.values();
	}

	values(): IterableIterator<V> {
		return this.#held()
			.map((d) => d.value)
			.values();
	}
}

/** One add, as the spec holds it: its entry, its owner, and whether its removal ran. */
class Rec<T> {
	entry: T;
	owner: Life;
	removed = false;

	constructor(entry: T, owner: Life) {
		this.entry = entry;
		this.owner = owner;
	}

	/** Its owner is open and its removal has not run. */
	get live(): boolean {
		return !this.removed && !this.owner.closed;
	}
}

/** A walk of the spec registry: reads the adds as they are at each step, never a copy. */
class Walk<T> implements Iterator<T> {
	#adds: () => readonly Rec<T>[];
	/** The next add to look at; past the end once done, for good. */
	#at = 0;

	constructor(adds: () => readonly Rec<T>[]) {
		this.#adds = adds;
	}

	next(): IteratorResult<T> {
		const adds = this.#adds();
		const i = adds.findIndex((r, k) => k >= this.#at && r.live);
		this.#at = i === -1 ? Infinity : i + 1;
		return i === -1 ? { value: undefined, done: true } : { value: adds[i]!.entry, done: false };
	}
}

/** The snapshot kept, and what it was taken over: the add count and the live count then. */
interface Kept<T> {
	list: readonly T[];
	adds: number;
	n: number;
}

/** The spec of `registry()`. */
class RegistrySpec<T> implements Registry<T> {
	/** What a refused add returns: one function per run, as registry.ts's shared `noop`. */
	#refused: () => void;
	/** Every add, in add order, dead ones too. */
	#recs: Rec<T>[] = [];
	/** An add since, or a removal (the live count only goes down between adds), makes the next
	 *  snapshot a new array. */
	#kept: Kept<T> | null = null;

	constructor(refused: () => void) {
		this.#refused = refused;
	}

	#held(): Rec<T>[] {
		return this.#recs.filter((r) => r.live);
	}

	/** Refused with an owner already ended: nothing held, and the removal does nothing. */
	add(entry: T, owner: Life): () => void {
		if (owner.closed) return this.#refused;
		const r = new Rec(entry, owner);
		this.#recs = [...this.#recs, r];
		return () => {
			r.removed = true;
		};
	}

	get size(): number {
		return this.#held().length;
	}

	[Symbol.iterator](): Iterator<T> {
		return new Walk(() => this.#recs);
	}

	/** The same array while nothing changed (§26: identity is one-to-one). */
	snapshot(): readonly T[] {
		const n = this.#held().length;
		if (this.#kept !== null && this.#kept.adds === this.#recs.length && this.#kept.n === n)
			return this.#kept.list;
		this.#kept = { list: this.#held().map((r) => r.entry), adds: this.#recs.length, n };
		return this.#kept.list;
	}
}

/** The spec of `registry()` and its static `keyed` (§26.10 item 7): run once per run, so both
 *  share one refused function. */
export const registrySpec = () => {
	const refused = (): void => {};
	return Object.assign(<T>(): Registry<T> => new RegistrySpec<T>(refused), {
		keyed: <K, V>(): KeyedRegistry<K, V> => new KeyedSpec<K, V>(refused)
	});
};

/** registry.ts casts each owner (`owner as Life`), so `rule.claims()` (§29). The longest run is 9
 *  sync caller steps; depth 11 leaves room for one pick more. */
export const registryBase = model()
	.spec(registry, registrySpec)
	.rules(() => [rule.claims()])
	.search(search.depth(11));

export default registryBase
	/** Two owners, adds and removals in any order, an owner that ends, an add to an ended owner (9
	 *  steps). */
	.scenario('owners and removals', (s) =>
		s
			.setup(() => {
				const gone = new Life();
				gone.close();
				return { r: registry<string>(), a: new Life(), b: new Life(), gone };
			})
			.callers(({ r, a, b, gone }) => ({
				a1: async () => {
					const off = r.add('a1', a);
					await caller.later();
					off();
				},
				b1: async () => {
					const off = r.add('b1', b);
					await caller.later();
					off();
				},
				a2: async () => r.add('a2', a),
				/** Refused: its owner has ended. */
				late: async () => r.add('x', gone),
				closer: async () => a.close(),
				size: async () => r.size,
				walker: async () => [...r]
			}))
	)

	/** Walks while entries go: one stepped by hand across removals and an owner's end (9 steps). */
	.scenario('a walk while entries go', (s) =>
		s
			.setup(() => ({ r: registry<string>(), a: new Life(), b: new Life() }))
			.callers(({ r, a, b }) => ({
				a1: async () => r.add('a1', a),
				b1: async () => {
					const off = r.add('b1', b);
					await caller.later();
					off();
				},
				a2: async () => r.add('a2', a),
				walker: async () => {
					const walk = r[Symbol.iterator]();
					await caller.later();
					walk.next();
					await caller.later();
					walk.next();
				},
				b_ends: async () => b.close(),
				a_ends: async () => a.close()
			}))
	)

	/** Snapshots: the same array while nothing changed; a kept one is not cut short by a removal (7
	 *  steps). `kept` is the keeper's snapshot and its length then, for the rule (§28: scenario
	 *  rules read setup values). */
	.scenario('snapshots', (s) =>
		s
			.setup(() => ({
				r: registry<string>(),
				a: new Life(),
				b: new Life(),
				kept: { snap: [] as readonly string[], n: 0 }
			}))
			.callers(({ r, a, b, kept }) => ({
				a1: async () => r.add('a1', a),
				b1: async () => {
					const off = r.add('b1', b);
					await caller.later();
					off();
				},
				keeper: async () => {
					kept.snap = r.snapshot();
					kept.n = kept.snap.length;
				},
				again: async () => r.snapshot(),
				b_ends: async () => b.close(),
				last: async () => r.snapshot()
			}))
			.rules(({ kept }) => [
				rule.always('a kept snapshot is not cut short', () => kept.snap.length === kept.n)
			])
	);

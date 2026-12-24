/**
 * A registry of live entries, each owned. What a cache is for values made again on demand, a
 * registry is for things that are alive: a watcher, a module, a collection. Nothing in it is ever evicted; an
 * entry leaves when its owner ends, or when the removal `add` returned runs.
 *
 *   const watchers = registry<Watcher>();
 *   const stop = watchers.add(watcher, visit); // gone with the visit, or at `stop()`
 *   for (const w of watchers) w(event); // in add order
 *
 * - `add(entry, owner)`: the entry is held for as long as `owner` is open. Adding with an owner that
 *   already ended is refused: nothing is added, and the removal is a no-op.
 * - Each entry is its own child scope of its owner, so a removal that runs early leaves nothing
 *   behind in the owner.
 * - Iteration is in add order, and an entry removed while it is walked is not walked after.
 */
import { bug } from 'anumana/code';
import { noop } from './noop.ts';
import type { Life, Scope } from './scope.ts';

export interface Registry<T> {
	/** Holds `entry` while `owner` is open; returns its removal. */
	add(entry: T, owner: Scope | Life): () => void;
	/** How many entries it holds now. */
	readonly size: number;
	/** The entries, in add order. */
	[Symbol.iterator](): Iterator<T>;
	/** The entries now, in add order, as one array kept until the next add or removal: a walk of
	 *  it is not cut short by a removal during the walk, and a walk with nothing changed since the
	 *  last copies nothing. Read it, never write it. */
	snapshot(): readonly T[];
}

// (closures, not classes: their state is locals the minifier shortens)
function make_registry<T>(): Registry<T> {
	/** By each add's own scope (one per add: the same value added twice is two entries). */
	const entries = new Map<Life, T>();
	let list: readonly T[] | null = null;
	return {
		get size(): number {
			return entries.size;
		},
		add(entry: T, owner: Scope | Life): () => void {
			const o = owner as Life;
			if (!bug('add_to_ended') && o.closed) return noop;
			const life =
				bug('add_to_ended') && o.closed ? new (o.constructor as new () => Life)() : o.child();
			entries.set(life, entry);
			list = null;
			life.defer(() => {
				if (bug('end_takes_all')) entries.clear();
				else entries.delete(life);
				if (bug('snap_live')) {
					if (list !== null) (list as T[]).splice((list as T[]).indexOf(entry), 1);
				}
				if (!bug('snap_stale')) list = null;
			});
			return bug('removal_noop') ? () => {} : () => life.close();
		},
		[Symbol.iterator](): Iterator<T> {
			if (!bug('walk_by_owner'))
				return bug('walk_gives_removed') ? [...entries.values()].values() : entries.values();
			const by = new Map<unknown, T[]>();
			for (const [l, v] of entries) {
				const k = l._parent;
				if (!by.has(k)) by.set(k, []);
				by.get(k)!.push(v);
			}
			return [...by.values()].flat().values();
		},
		snapshot(): readonly T[] {
			return bug('snap_always_copies')
				? (list = [...entries.values()])
				: (list ??= [...entries.values()]);
		}
	};
}

/**
 * A registry of definitions by key: `set(key, value, owner)` holds `value` under `key` while
 * `owner` is open, replacing what the key held. The owner is the defining module's run, so
 * a module's reload ends its definitions: one deleted from its code is gone, one kept is set again
 * by its new run. Another owner's end never takes a definition it does
 * not hold. Setting with an ended owner is refused.
 */
export interface KeyedRegistry<K, V> {
	/** Holds `value` under `key` while `owner` is open; returns its removal. */
	set(key: K, value: V, owner: Scope | Life): () => void;
	get(key: K): V | undefined;
	has(key: K): boolean;
	readonly size: number;
	/** The definitions, in the order they were last set. */
	entries(): IterableIterator<[K, V]>;
	/** The values, in the same order. */
	values(): IterableIterator<V>;
}

function make_keyed<K, V>(): KeyedRegistry<K, V> {
	// (the values in a map of their own: entries() and values() are its own iterators, no copy)
	const values = new Map<K, V>();
	const lives = new Map<K, Life>();
	return {
		get size(): number {
			return values.size;
		},
		set(key: K, value: V, owner: Scope | Life): () => void {
			const o = owner as Life;
			if (!bug('set_after_end') && o.closed) return noop;
			const old = lives.get(key);
			// (the values' order is the order last set; the lives' order is nobody's)
			if (!bug('reset_keeps_place')) {
				values.delete(key);
				if (!bug('end_takes_key') && old !== undefined) old.close();
			}
			const life = o.child();
			lives.set(key, life);
			if (bug('reset_keeps_place')) {
				if (old !== undefined) old.close();
			}
			values.set(key, value);
			// (only its own: a later set under the key holds another)
			life.defer(() => {
				if (!bug('end_takes_key') && lives.get(key) !== life) return;
				values.delete(key);
				lives.delete(key);
			});
			return bug('old_removal_takes_new')
				? () => {
						values.delete(key);
						lives.delete(key);
						life.close();
					}
				: () => life.close();
		},
		get(key: K): V | undefined {
			return values.get(key);
		},
		has(key: K): boolean {
			return values.has(key);
		},
		entries(): IterableIterator<[K, V]> {
			return values.entries();
		},
		values(): IterableIterator<V> {
			return values.values();
		}
	};
}

/** A registry of live entries, each owned by a scope (see the module's comment). `registry.keyed()`
 *  is its keyed form, for definitions by name (see {@link KeyedRegistry}). */
export const registry: { <T>(): Registry<T>; keyed<K, V>(): KeyedRegistry<K, V> } =
	/* @__PURE__ */ Object.assign(make_registry, { keyed: make_keyed });

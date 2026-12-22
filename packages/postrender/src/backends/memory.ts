/**
 * `memory({ maxBytes, ttl? })` (§11.1): one process's backend, bounded by bytes, least recently
 * used first out. Its compare is in the same synchronous step as its write, so `ifOlderThan` is
 * atomic and `Once` holds. Entries end on read (`expires`), never by a timer.
 */
import { cache, clock, type Cache } from '@ogygia/machine';
import type { Backend, BackendCaps, MetaStore, PageEntry, VaryEntry } from '../types.ts';
import { defineBackend, expired, not_written } from './define.ts';

/** The largest entry memory keeps (§11.1). */
export const MEMORY_MAX_VALUE_BYTES: number = 8 * 1024 * 1024;
const META_MAX = 10_000;

export interface MemoryOptions {
	/** The most bytes it keeps (entries' JSON size). */
	readonly maxBytes: number;
	/** A further cap on how long an entry is kept, in seconds. */
	readonly ttl?: number;
	/** Its clock, epoch ms. Default the platform's wall clock, read when asked. */
	readonly now?: () => number;
}

type Kept<E> = { entry: VaryEntry<E>; id: string; tags: readonly string[]; bytes: number };

/** An index of keys by a name (a resource id, a tag). */
export class KeyIndex {
	readonly #m = new Map<string, Set<string>>();
	add(name: string, key: string): void {
		let set = this.#m.get(name);
		if (set === undefined) this.#m.set(name, (set = new Set()));
		set.add(key);
	}
	remove(name: string, key: string): void {
		const set = this.#m.get(name);
		if (set === undefined) return;
		set.delete(key);
		if (set.size === 0) this.#m.delete(name);
	}
	keys(name: string): readonly string[] {
		return [...(this.#m.get(name) ?? [])];
	}
	/** Every key under a name that starts with `prefix`. */
	prefixed(prefix: string): readonly string[] {
		const out: string[] = [];
		for (const [name, set] of this.#m) if (name.startsWith(prefix)) out.push(...set);
		return out;
	}
}

/** The bytes an entry weighs: its JSON's UTF-8 length. */
export const entry_bytes = (e: unknown): number =>
	new TextEncoder().encode(JSON.stringify(e)).length;

/** Whether `ifOlderThan` lets a put replace `old` (§29.4): no entry, another build or host, or
 *  written before the number. */
export function may_replace(
	old: VaryEntry<unknown> | undefined | null,
	next: VaryEntry<unknown>,
	if_older_than: number | undefined
): boolean {
	if (if_older_than === undefined || old == null) return true;
	if (old.build !== next.build || old.host !== next.host) return true;
	return old.written < if_older_than;
}

/** The memory cache's weight scale: an entry weighs its share of `maxBytes` in millionths. */
const SHARES = 1_000_000;

export function memory<E = PageEntry>(o: MemoryOptions): Backend<E> {
	const now = o.now ?? (() => clock.wall());
	const by_id = new KeyIndex();
	const by_tag = new KeyIndex();
	const entries: Cache<string, Kept<E>> = cache<string, Kept<E>>({
		name: 'postrender memory backend',
		// the build reads `max` (its runtime check folds away), so `maxBytes` is a share of it
		max: SHARES,
		weigh: (k) => Math.ceil((k.bytes * SHARES) / o.maxBytes),
		onEvict: (key, kept) => {
			by_id.remove(kept.id, key);
			for (const t of kept.tags) by_tag.remove(t, key);
		}
	});
	const metas: Cache<string, string> = cache<string, string>({
		name: 'postrender memory meta',
		max: META_MAX
	});
	const caps: BackendCaps = Object.freeze({
		ttl: 'on-read',
		atomicCompare: true,
		consistency: 'strong',
		lagMs: 0,
		maxValueBytes: MEMORY_MAX_VALUE_BYTES,
		shared: false
	});
	const read = (key: string): VaryEntry<E> | null => {
		const kept = entries.get(key);
		if (kept === undefined) return null;
		if (expired(kept.entry, now())) {
			entries.delete(key);
			return null;
		}
		return kept.entry;
	};
	const meta: MetaStore = {
		get: async (key) => metas.get(key) ?? null,
		put: async (key, value, m) => {
			if (m.ifAbsent && metas.has(key)) return false;
			return metas.set(key, value, { keep: m.ttl * 1000 });
		},
		delete: async (key, if_value) => {
			if (!metas.has(key) || (if_value !== undefined && metas.peek(key) !== if_value)) return false;
			return metas.delete(key);
		}
	};
	const drop = (keys: readonly string[], out: Set<string>): void => {
		for (const key of keys) {
			const kept = entries.peek(key);
			if (kept === undefined) continue;
			out.add(kept.id);
			entries.delete(key);
		}
	};
	return defineBackend<E>({
		name: 'memory',
		caps,
		meta,
		get: async (key) => read(key),
		getNow: read,
		async put(key, entry, p) {
			if (!may_replace(read(key), entry, p.ifOlderThan)) return false;
			const cap = o.ttl === undefined ? Infinity : now() + o.ttl * 1000;
			const kept_entry = entry.expires > cap ? { ...entry, expires: cap } : entry;
			if (expired(kept_entry, now())) return true;
			const bytes = entry_bytes(kept_entry);
			if (bytes > MEMORY_MAX_VALUE_BYTES)
				throw not_written(`memory: an entry of ${bytes} bytes is over ${MEMORY_MAX_VALUE_BYTES}`);
			const old = entries.peek(key);
			if (old !== undefined) {
				by_id.remove(old.id, key);
				for (const t of old.tags) by_tag.remove(t, key);
			}
			if (!entries.set(key, { entry: kept_entry, id: p.id, tags: p.tags, bytes })) {
				// what the key held stays: so does its index
				if (old !== undefined) {
					by_id.add(old.id, key);
					for (const t of old.tags) by_tag.add(t, key);
				}
				throw not_written(`memory: ${key} does not fit maxBytes (${o.maxBytes})`);
			}
			by_id.add(p.id, key);
			for (const t of p.tags) by_tag.add(t, key);
			return true;
		},
		async evict(sel) {
			const out = new Set<string>();
			if ('ids' in sel) for (const id of sel.ids) drop(by_id.keys(id), out);
			else if ('idPrefix' in sel) drop(by_id.prefixed(sel.idPrefix), out);
			else for (const t of sel.tags) drop(by_tag.keys(t), out);
			return [...out];
		},
		async *keys(id) {
			yield* by_id.keys(id);
		},
		size: async () => ({ entries: entries.size, bytes: entries.weight })
	});
}

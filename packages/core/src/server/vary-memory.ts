/**
 * The vary store's in-memory backend: one process's, bounded, least recently used first out. Its
 * compare is in the same synchronous step as its write, so `ifOlderThan` is atomic and `Once` holds.
 */
import { cache, type Cache } from '@ogygia/machine';
import type { BackendCaps, MetaStore, NotWritten, VaryBackend, VaryEntry } from '../plugin/vary.ts';

type Kept<E> = { entry: VaryEntry<E>; id: string; tags: readonly string[] };

/** A refusal the backend knows it did not write. */
function not_written(message: string): NotWritten {
	return Object.assign(new Error(message), { written: false as const });
}

export interface MemoryOptions<E> {
	/** The most total weight it keeps. Default 1000 (entries, each of weight 1). */
	readonly max?: number;
	/** An entry's weight against `max`. Default 1. */
	readonly weigh?: (entry: VaryEntry<E>) => number;
	/** Its clock (epoch ms), for `ifOlderThan` and the entries' ends. Default `Date.now`. */
	readonly now?: () => number;
}

const META_MAX = 10_000;

/** An in-memory vary backend. `peek` reads an entry without counting as a use (tests, rules). */
export function memory_backend<E>(o: MemoryOptions<E> = {}): VaryBackend<E> & {
	peek(key: string): VaryEntry<E> | null;
	clear(): void;
} {
	// (read when asked, as the store reads it: a clock a test sets is the one it reads)
	// oxlint-disable-next-line ogygia/ports -- the vary store's own clock (`StoresOptions.now`'s default): entries' times are on it
	const now = o.now ?? (() => Date.now());
	const by_id = new Map<string, Set<string>>();
	const by_tag = new Map<string, Set<string>>();
	const index = (m: Map<string, Set<string>>, k: string, key: string, add: boolean) => {
		let set = m.get(k);
		if (add) {
			if (set === undefined) m.set(k, (set = new Set()));
			set.add(key);
		} else if (set !== undefined) {
			set.delete(key);
			if (set.size === 0) m.delete(k);
		}
	};
	const entries: Cache<string, Kept<E>> = cache<string, Kept<E>>({
		name: 'vary memory backend',
		max: o.max ?? 1000,
		weigh: o.weigh === undefined ? undefined : (k) => o.weigh!(k.entry),
		onEvict: (key, kept) => {
			index(by_id, kept.id, key, false);
			for (const t of kept.tags) index(by_tag, t, key, false);
		}
	});
	const metas: Cache<string, string> = cache<string, string>({
		name: 'vary memory meta',
		max: META_MAX
	});
	const caps: BackendCaps = Object.freeze({
		ttl: 'native',
		atomicCompare: true,
		consistency: 'strong',
		lagMs: 0,
		maxValueBytes: Number.MAX_SAFE_INTEGER,
		shared: false
	});
	const drop = (keys: Iterable<string> | undefined, out: Set<string>) => {
		for (const key of keys ?? []) {
			const kept = entries.peek(key);
			if (kept === undefined) continue;
			out.add(kept.id);
			entries.delete(key);
		}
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
	return {
		caps,
		meta,
		peek: (key) => entries.peek(key)?.entry ?? null,
		clear: () => entries.clear(),
		get: async (key) => entries.get(key)?.entry ?? null,
		getNow: (key) => entries.get(key)?.entry ?? null,
		put: async (key, entry, p) => {
			const old = entries.peek(key)?.entry;
			if (
				p.ifOlderThan !== undefined &&
				old !== undefined &&
				old.build === entry.build &&
				old.host === entry.host &&
				old.written >= p.ifOlderThan
			)
				return false;
			const keep = entry.expires - now();
			if (keep <= 0) return true;
			if (!entries.set(key, { entry, id: p.id, tags: p.tags }, { keep }))
				throw not_written(`the vary memory backend cannot hold ${key}: past its max`);
			index(by_id, p.id, key, true);
			for (const t of p.tags) index(by_tag, t, key, true);
			return true;
		},
		evict: async (sel) => {
			const out = new Set<string>();
			if ('ids' in sel) for (const id of sel.ids) drop(by_id.get(id), out);
			else if ('idPrefix' in sel) {
				for (const [id, keys] of by_id) if (id.startsWith(sel.idPrefix)) drop(keys, out);
			} else for (const t of sel.tags) drop(by_tag.get(t), out);
			return [...out];
		},
		keys: async function* (id) {
			yield* by_id.get(id) ?? [];
		},
		size: async () => ({ entries: entries.size, bytes: entries.weight })
	};
}

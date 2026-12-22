/**
 * `tiered([a, b, …])` (§11.1): reads tier by tier and back-fills earlier tiers on a hit; writes go
 * to every tier, last first; evicts reach every tier. The last tier is the truth: its caps are the
 * backend's, and its outcome is the put's (§29.4). An earlier tier's failure is that tier's
 * back-fill, never the put's.
 */
import { cache, say } from '@ogygia/machine';
import { SAY_MAX } from '../defaults.ts';
import { warn } from '../messages.ts';
import type { Backend, BackendCaps, PageEntry, VaryEntry } from '../types.ts';
import { defineBackend } from './define.ts';

/** The page store's bus receiver (§15): evicts these ids (or everything, `'*'`) from the tiers that
 *  are not shared, this process's own, and from no shared tier. */
export const LOCAL_EVICT: unique symbol = Symbol.for('ogygia.postrender.local-evict');

/** Where a back-fill's id and tags come from: the write that made the entry, kept per key. An
 *  entry carries neither, so a tier is back-filled only with what this process wrote (or filled),
 *  and never unindexed: an entry an evict could not reach is not kept. */
type Filed = { id: string; tags: readonly string[] };
/** How many keys' id and tags a process remembers for back-fills. */
const FILED_MAX = 10_000;

export function tiered<E = PageEntry>(tiers: readonly Backend<E>[]): Backend<E> {
	if (tiers.length === 0) throw new TypeError('tiered(): give at least one backend');
	const last = tiers[tiers.length - 1]!;
	const streak = say({ max: SAY_MAX });
	const filed = cache<string, Filed>({ name: 'postrender tiered index', max: FILED_MAX });
	const caps: BackendCaps = Object.freeze({
		ttl: tiers.every((t) => t.caps.ttl === 'native') ? 'native' : 'on-read',
		atomicCompare: last.caps.atomicCompare,
		consistency: last.caps.consistency,
		lagMs: Math.max(...tiers.map((t) => t.caps.lagMs)),
		maxValueBytes: Math.min(...tiers.map((t) => t.caps.maxValueBytes)),
		shared: last.caps.shared,
		...(tiers.some((t) => t.caps.maxKeyBytes !== undefined)
			? { maxKeyBytes: Math.min(...tiers.flatMap((t) => t.caps.maxKeyBytes ?? [])) }
			: {}),
		...(tiers.some((t) => t.caps.keyWritesPerSec !== undefined)
			? { keyWritesPerSec: Math.min(...tiers.flatMap((t) => t.caps.keyWritesPerSec ?? [])) }
			: {})
	});
	const tier_failed = (t: Backend<E>, op: string, error: unknown): void => {
		streak.once(`${t.name}\0${op}`, () =>
			warn('postrender_store_failed', { backend: `tiered ${t.name}`, op }, error)
		);
	};
	const fill = async (upto: number, key: string, entry: VaryEntry<E>): Promise<void> => {
		const f = filed.get(key);
		if (f === undefined) return;
		const ttl = entry.expires - entry.written;
		await Promise.all(
			tiers
				.slice(0, upto)
				.map((t) =>
					t.put(key, entry, { ttl, id: f.id, tags: f.tags }).catch((e) => tier_failed(t, 'fill', e))
				)
		);
	};
	const local = tiers.filter((t) => !t.caps.shared);
	const backend = defineBackend<E>({
		name: `tiered(${tiers.map((t) => t.name).join(',')})`,
		caps,
		meta: last.meta,
		async get(key) {
			for (let i = 0; i < tiers.length; i++) {
				const e = await tiers[i]!.get(key);
				if (e !== null) {
					if (i > 0) await fill(i, key, e);
					return e;
				}
			}
			return null;
		},
		async put(key, entry, o) {
			const wrote = await last.put(key, entry, o);
			if (!wrote) return false;
			filed.set(key, { id: o.id, tags: o.tags });
			for (let i = tiers.length - 2; i >= 0; i--) {
				const t = tiers[i]!;
				await t
					.put(key, entry, { ...o, ifOlderThan: undefined })
					.catch((e) => tier_failed(t, 'put', e));
			}
			return true;
		},
		async evict(sel) {
			const all = await Promise.all(tiers.map((t) => t.evict(sel)));
			return [...new Set(all.flat())];
		},
		...(last.keys ? { keys: (id: string) => last.keys!(id) } : {}),
		...(last.size ? { size: () => last.size!() } : {})
	});
	if (local.length === 0) return backend;
	return Object.assign(backend, {
		[LOCAL_EVICT]: async (ids: readonly string[] | '*'): Promise<void> => {
			await Promise.all(local.map((t) => t.evict(ids === '*' ? { idPrefix: '' } : { ids })));
		}
	});
}

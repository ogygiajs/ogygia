/**
 * `defineBackend` (§11.1): a backend as given, with its caps checked and every call watched. A
 * failed read is a miss; a failed write or evict keeps its rejection (core reads what it means,
 * §29.4) and is said. Either way the failure is said once per streak of failures, by operation.
 *
 * @packageDocumentation
 */
import { say } from '@ogygia/machine';
import { SAY_MAX } from '../defaults.ts';
import { OgygiaError, warn } from '../messages.ts';
import type { Backend, BackendCaps, MetaStore, PageEntry, VaryEntry } from '../types.ts';

const CAPS_TTL = ['native', 'on-read'];
const CAPS_CONSISTENCY = ['strong', 'eventual'];

/** Why `caps` cannot be right, or null. A strong backend has no lag; a lag is a whole number of ms. */
export function caps_problem(caps: BackendCaps): string | null {
	if (!CAPS_TTL.includes(caps.ttl)) return `caps.ttl is ${String(caps.ttl)}`;
	if (!CAPS_CONSISTENCY.includes(caps.consistency))
		return `caps.consistency is ${String(caps.consistency)}`;
	if (!Number.isInteger(caps.lagMs) || caps.lagMs < 0) return `caps.lagMs is ${caps.lagMs}`;
	if (caps.consistency === 'strong' && caps.lagMs !== 0)
		return 'caps.lagMs must be 0 for a strong backend';
	if (caps.consistency === 'eventual' && caps.lagMs === 0)
		return 'caps.lagMs must bound how long an eventual backend may lag';
	if (!(caps.maxValueBytes > 0)) return `caps.maxValueBytes is ${caps.maxValueBytes}`;
	if (caps.maxKeyBytes !== undefined && !(caps.maxKeyBytes > 0))
		return `caps.maxKeyBytes is ${caps.maxKeyBytes}`;
	if (caps.keyWritesPerSec !== undefined && !(caps.keyWritesPerSec > 0))
		return `caps.keyWritesPerSec is ${caps.keyWritesPerSec}`;
	return null;
}

/** A backend as given, its caps checked, every call watched (§11.1). */
export function defineBackend<E = PageEntry>(b: Backend<E>): Backend<E> {
	const problem = caps_problem(b.caps);
	if (problem !== null)
		throw new OgygiaError('postrender_backend_caps_invalid', { backend: b.name, why: problem });
	const streak = say({ max: SAY_MAX });
	const failed = (op: string, error: unknown): void => {
		streak.once(op, () => warn('postrender_store_failed', { backend: b.name, op }, error));
	};
	const watched =
		<A extends unknown[], R>(op: string, f: (...a: A) => Promise<R>) =>
		async (...a: A): Promise<R> => {
			try {
				const r = await f(...a);
				streak.ok(op);
				return r;
			} catch (error) {
				failed(op, error);
				throw error;
			}
		};
	const meta: MetaStore = {
		get: watched('meta.get', (k: string) => b.meta.get(k)),
		put: watched('meta.put', (k: string, v: string, o: { ttl: number; ifAbsent?: boolean }) =>
			b.meta.put(k, v, o)
		),
		delete: watched('meta.delete', (k: string, v?: string) => b.meta.delete(k, v))
	};
	const get = watched('get', (k: string) => b.get(k));
	const out: Backend<E> = {
		name: b.name,
		caps: b.caps,
		meta,
		async get(key: string): Promise<VaryEntry<E> | null> {
			try {
				return await get(key);
				// oxlint-disable-next-line ogygia/no-silent-failures -- said by `watched`; a read that fails is a miss, so the page renders
			} catch {
				return null;
			}
		},
		put: watched('put', (k: string, e: VaryEntry<E>, o: Parameters<Backend<E>['put']>[2]) =>
			b.put(k, e, o)
		),
		evict: watched('evict', (sel: Parameters<Backend<E>['evict']>[0]) => b.evict(sel))
	};
	if (b.getNow) out.getNow = b.getNow.bind(b);
	if (b.keys) out.keys = b.keys.bind(b);
	if (b.size) out.size = watched('size', () => b.size!());
	return out;
}

/** A put rejection whose backend knows nothing was written (§29.4). */
export function not_written(message: string, cause?: unknown): Error & { readonly written: false } {
	return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), {
		written: false as const
	});
}

/** Whether an entry has ended: `now >= expires`, checked on every read, on every backend. */
export const expired = (e: { expires: number }, now: number): boolean => now >= e.expires;

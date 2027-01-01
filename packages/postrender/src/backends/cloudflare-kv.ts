/**
 * `cloudflareKv(ns)` (§11.1, §29.4), from `@ogygia/postrender/cloudflare-kv`: a backend on a
 * Workers KV namespace binding. KV has no conditional write, so a put is get-then-put
 * (`atomicCompare: false`; `Once` becomes `WritesBounded`) and a lease on it holds per process
 * only. Reads lag writes by up to 60 s. A key takes one write per second: a second write within
 * the second is a 429, which is `false` for an entry (another writer just won) and, for a `meta`
 * record, a wait for the key's next write window (below).
 *
 * The index is kept as keys: `i:<id>\0<h>` and `t:<tag>\0<h>`, each holding the entry's key, so an
 * evict lists by resource id or tag (`list({ prefix })`), never scans entry keys. An evict runs a
 * second pass once KV's read lag has passed (`KV_LAG_MS`), so a put that raced the first is taken
 * out too; a page stored fresh in that window is taken out with it, and renders again.
 *
 * @packageDocumentation
 */
import { clock, scope, type Scope } from '@ogygia/machine';
import { h36 } from '../hash.ts';
import type { Backend, BackendCaps, MetaStore, PageEntry, VaryEntry } from '../types.ts';
import { defineBackend, expired, not_written } from './define.ts';
import { warn } from '../messages.ts';

/** The binding surface the backend needs (a Workers `KVNamespace`). */
export interface KvNamespaceLike {
	get(key: string, type: 'text'): Promise<string | null>;
	put(key: string, value: string, o?: { expirationTtl?: number }): Promise<void>;
	delete(key: string): Promise<void>;
	list(o: { prefix: string; cursor?: string; limit?: number }): Promise<{
		keys: readonly { name: string }[];
		list_complete: boolean;
		cursor?: string;
	}>;
}

/** KV's shortest `expirationTtl`, in seconds: an entry asked for less is kept this long, and the
 *  store's `expires` check ends it on time. */
export const KV_MIN_TTL_SEC = 60;
/** How long a KV write may stay unseen by another reader (§22). */
export const KV_LAG_MS = 60_000;
/** KV's longest key, in bytes. */
export const KV_MAX_KEY_BYTES = 512;
/** Writes per second one KV key takes. */
export const KV_KEY_WRITES_PER_SEC = 1;
/** How many write windows a `meta` put waits through for a key another process keeps writing. */
export const KV_META_WINDOWS = 3;

const STATUS_429_RE = /\b429\b/;
const STATUS_4XX_RE = /\b4\d\d\b/;
const INDEX_ID_MAX_CHARS = 400;

/** What a KV write's rejection says (§29.4): `rate` (429: a write to the key just landed), `refused`
 *  (other 4xx: nothing written), or `unknown`. */
export function kv_refusal(error: unknown): 'rate' | 'refused' | 'unknown' {
	const message = error instanceof Error ? error.message : String(error);
	const status = (error as { status?: unknown } | null)?.status;
	const text = typeof status === 'number' ? `${status} ${message}` : message;
	if (STATUS_429_RE.test(text)) return 'rate';
	if (STATUS_4XX_RE.test(text)) return 'refused';
	return 'unknown';
}

type Kept<E> = { e: VaryEntry<E>; id: string; tags: readonly string[] };
type MetaKept = { v: string; exp: number };

export interface CloudflareKvOptions {
	readonly prefix?: string;
	readonly now?: () => number;
	/** The scope the backend's timers live in. Default its own. */
	readonly owner?: Scope;
}

export function cloudflareKv<E = PageEntry>(
	ns: KvNamespaceLike,
	o: CloudflareKvOptions = {}
): Backend<E> {
	const p = o.prefix ?? 'og:';
	const now = o.now ?? (() => clock.wall());
	const life = o.owner ?? scope();
	const k_entry = (key: string): string => `${p}e:${key}`;
	const k_meta = (key: string): string => `${p}m:${key}`;
	// @why a KV key is at most 512 bytes, so an id longer than the cap is hashed in its index key (test: test/comments-a-backends.test.ts › a Workers KV entry whose resource id is too long for a key is still evicted by that id)
	const id_part = (id: string): string => (id.length > INDEX_ID_MAX_CHARS ? `~${h36(id)}` : id);
	const k_id = (id: string, key: string): string => `${p}i:${id_part(id)}\0${h36(key)}`;
	const k_tag = (tag: string, key: string): string => `${p}t:${tag}\0${h36(key)}`;
	const ttl_sec = (ms: number): number => Math.max(KV_MIN_TTL_SEC, Math.ceil(ms / 1000));
	const window_ms = 1000 / KV_KEY_WRITES_PER_SEC;
	const last_meta_write_at = new Map<string, number>();
	const sleep = (ms: number): Promise<void> =>
		new Promise((r) => {
			life.timeout(r, ms);
		});

	const caps: BackendCaps = Object.freeze({
		ttl: 'native',
		atomicCompare: false,
		consistency: 'eventual',
		lagMs: KV_LAG_MS,
		maxValueBytes: 25 * 1024 * 1024,
		shared: true,
		maxKeyBytes: KV_MAX_KEY_BYTES,
		keyWritesPerSec: KV_KEY_WRITES_PER_SEC
	});

	const list_all = async (prefix: string): Promise<string[]> => {
		const out: string[] = [];
		let cursor: string | undefined;
		for (;;) {
			const page = await ns.list(cursor === undefined ? { prefix } : { prefix, cursor });
			out.push(...page.keys.map((k) => k.name));
			if (page.list_complete || page.cursor === undefined) return out;
			cursor = page.cursor;
		}
	};

	const read_entry = async (key: string): Promise<Kept<E> | null> => {
		const raw = await ns.get(k_entry(key), 'text');
		if (raw === null) return null;
		try {
			return JSON.parse(raw) as Kept<E>;
			// oxlint-disable-next-line ogygia/no-silent-failures -- an entry that does not parse is a miss: the page renders again and replaces it
		} catch {
			return null;
		}
	};

	const drop_entry = async (key: string): Promise<void> => {
		const kept = await read_entry(key);
		if (kept === null) return;
		await ns.delete(k_entry(key));
		await Promise.all(
			[k_id(kept.id, key), ...kept.tags.map((t) => k_tag(t, key))].map((k) => ns.delete(k))
		);
	};

	const evict_pass = async (
		prefixes: readonly string[]
	): Promise<{ ids: Set<string>; keys: Set<string> }> => {
		const ids = new Set<string>();
		const keys = new Set<string>();
		for (const prefix of prefixes) {
			for (const index_key of await list_all(prefix)) {
				const key = await ns.get(index_key, 'text');
				if (key !== null) {
					keys.add(key);
					const kept = await read_entry(key);
					if (kept !== null) ids.add(kept.id);
					await ns.delete(k_entry(key));
				}
				await ns.delete(index_key);
			}
		}
		return { ids, keys };
	};

	// @why KV has no conditional write and its reads lag its writes, so a put for a page can land between an evict's entry delete and its index delete, leaving an entry no index names; a second pass once the lag has passed takes out every entry the first one reached and what its index names now (test: test/comments-a-backends.test.ts › a Workers KV put that lands while its page is evicted is taken out by the evict’s second pass, once KV’s read lag has passed (#3277))
	const evict_by_index_prefixes = async (prefixes: readonly string[]): Promise<string[]> => {
		const first = await evict_pass(prefixes);
		life.timeout(() => {
			const again = async (): Promise<void> => {
				await evict_pass(prefixes);
				for (const key of first.keys) await drop_entry(key);
			};
			again().catch((error: unknown) =>
				warn(
					'postrender_evict_failed',
					{ what: `cloudflareKv's second pass over ${prefixes.join(', ')}` },
					error
				)
			);
		}, KV_LAG_MS);
		return [...first.ids];
	};

	// @why a KV key takes one write per second and answers a second one with a 429 (test: test/comments-a-backends.test.ts › a Workers KV meta write another process just made waits a window and lands, and gives up after KV_META_WINDOWS)
	const meta_write_in_key_rate = async (key: string, value: string, ttl: number): Promise<void> => {
		for (let n = 1; ; n++) {
			const since = now() - (last_meta_write_at.get(key) ?? -Infinity);
			if (since < window_ms) await sleep(window_ms - since);
			try {
				last_meta_write_at.set(key, now());
				await ns.put(k_meta(key), JSON.stringify({ v: value, exp: now() + ttl * 1000 }), {
					expirationTtl: ttl_sec(ttl * 1000)
				});
				return;
			} catch (error) {
				const why = kv_refusal(error);
				if (why === 'refused') throw not_written(`cloudflareKv: meta ${key} refused`, error);
				if (why !== 'rate' || n >= KV_META_WINDOWS) throw error;
			}
		}
	};

	const meta_read = async (key: string): Promise<string | null> => {
		const raw = await ns.get(k_meta(key), 'text');
		if (raw === null) return null;
		try {
			const m = JSON.parse(raw) as MetaKept;
			return now() >= m.exp ? null : m.v;
			// oxlint-disable-next-line ogygia/no-silent-failures -- a record that does not parse is absent
		} catch {
			return null;
		}
	};

	const meta: MetaStore = {
		get: meta_read,
		async put(key, value, m) {
			if (m.ifAbsent && (await meta_read(key)) !== null) return false;
			await meta_write_in_key_rate(key, value, m.ttl);
			return true;
		},
		async delete(key, if_value) {
			const cur = await meta_read(key);
			if (cur === null || (if_value !== undefined && cur !== if_value)) return false;
			await ns.delete(k_meta(key));
			return true;
		}
	};

	return defineBackend<E>({
		name: 'cloudflare-kv',
		caps,
		meta,
		async get(key) {
			const kept = await read_entry(key);
			if (kept === null || expired(kept.e, now())) return null;
			return kept.e;
		},
		async put(key, entry, opts) {
			const cur = await read_entry(key);
			if (
				cur !== null &&
				opts.ifOlderThan !== undefined &&
				cur.e.build === entry.build &&
				cur.e.host === entry.host &&
				cur.e.written >= opts.ifOlderThan
			)
				return false;
			const keep = ttl_sec(Math.min(opts.ttl, entry.expires - now()));
			// @why a 429 on a KV key means another write to it just landed, here the same entry key (test: test/comments-a-backends.test.ts › a Workers KV put writes its index keys before its entry, and an index key another writer just wrote does not fail it)
			await Promise.all(
				[k_id(opts.id, key), ...opts.tags.map((t) => k_tag(t, key))].map((k) =>
					ns.put(k, key, { expirationTtl: keep }).catch((error: unknown) => {
						if (kv_refusal(error) !== 'rate') throw error;
					})
				)
			);
			try {
				await ns.put(
					k_entry(key),
					JSON.stringify({ e: entry, id: opts.id, tags: opts.tags } satisfies Kept<E>),
					{ expirationTtl: keep }
				);
			} catch (error) {
				const why = kv_refusal(error);
				if (why === 'rate') return false;
				if (why === 'refused') throw not_written(`cloudflareKv: ${key} refused`, error);
				throw error;
			}
			return true;
		},
		async evict(sel) {
			if ('ids' in sel)
				return evict_by_index_prefixes(sel.ids.map((id) => `${p}i:${id_part(id)}\0`));
			if ('tags' in sel) return evict_by_index_prefixes(sel.tags.map((t) => `${p}t:${t}\0`));
			return evict_by_index_prefixes([`${p}i:${sel.idPrefix}`]);
		},
		async *keys(id) {
			for (const index_key of await list_all(`${p}i:${id_part(id)}\0`)) {
				const key = await ns.get(index_key, 'text');
				if (key !== null) yield key;
			}
		}
	});
}

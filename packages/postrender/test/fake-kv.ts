import type { KvNamespaceLike } from '../src/backends/cloudflare-kv.ts';

/** A Workers KV namespace in memory that refuses a second write to one key within a second with a
 *  429, as KV does (§22). */
export function fakeKv(now: () => number = Date.now): KvNamespaceLike & { writes: string[] } {
	const data = new Map<string, string>();
	const last = new Map<string, number>();
	const writes: string[] = [];
	return {
		writes,
		async get(key) {
			return data.get(key) ?? null;
		},
		async put(key, value) {
			const at = last.get(key);
			if (at !== undefined && now() - at < 1000)
				throw Object.assign(new Error('429 Too Many Requests'), { status: 429 });
			last.set(key, now());
			data.set(key, value);
			writes.push(key);
		},
		async delete(key) {
			data.delete(key);
		},
		async list({ prefix }) {
			return {
				keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
				list_complete: true
			};
		}
	};
}

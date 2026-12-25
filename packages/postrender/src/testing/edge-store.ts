/**
 * The emulator's CDN (§23.3, §24.2): a key-value cache that obeys the lifetime it is given, the key
 * the platform forms, and tag purges. One store per emulated edge; the platform runners decide
 * what forms the key (the Cache API's URL, Akamai's variable, CloudFront's cache policy headers).
 *
 * @packageDocumentation
 */

/** A kept answer. */
export interface Kept {
	readonly status: number;
	readonly headers: readonly (readonly [string, string])[];
	readonly body: Uint8Array<ArrayBuffer>;
	/** Epoch ms past which it is not served. */
	readonly until: number;
	readonly tags: readonly string[];
}

const list = (v: string | null | undefined): string[] =>
	(v ?? '')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);

const SECONDS_RE = /^(s-maxage|max-age)=(\d+)$/i;

/** Seconds a cache keeps an answer by the first header in `fields` that says anything: `s-maxage`
 *  before `max-age`; `private` and `no-store` keep nothing. Null: not kept. */
export function lifetime_of(headers: Headers, fields: readonly string[]): number | null {
	for (const f of fields) {
		const v = headers.get(f);
		if (v === null) continue;
		const parts = list(v).map((p) => p.toLowerCase());
		if (parts.includes('private') || parts.includes('no-store')) return null;
		let max: number | null = null;
		let shared: number | null = null;
		for (const p of parts) {
			const m = SECONDS_RE.exec(p);
			if (!m) continue;
			if (m[1]!.toLowerCase() === 's-maxage') shared = Number(m[2]);
			else max = Number(m[2]);
		}
		const s = shared ?? max;
		return s === null || s <= 0 ? null : s;
	}
	return null;
}

export class EdgeStore {
	readonly #kept = new Map<string, Kept>();
	readonly #now: () => number;
	/** The response header whose comma list a tag purge matches. */
	readonly tag_header: string;
	hits = 0;
	misses = 0;

	constructor(now: () => number, tag_header: string) {
		this.#now = now;
		this.tag_header = tag_header;
	}

	get(key: string): Kept | undefined {
		const k = this.#kept.get(key);
		if (k === undefined) return undefined;
		if (this.#now() >= k.until) {
			this.#kept.delete(key);
			return undefined;
		}
		return k;
	}

	/** Keeps `res` under `key` for `seconds`; its body is read here. */
	async put(key: string, res: Response, seconds: number): Promise<void> {
		const body = new Uint8Array(await res.arrayBuffer());
		this.#kept.set(key, {
			status: res.status,
			headers: [...res.headers],
			body,
			until: this.#now() + seconds * 1000,
			tags: list(res.headers.get(this.tag_header))
		});
	}

	delete(key: string): boolean {
		return this.#kept.delete(key);
	}

	/** Drops every copy that carries one of `tags`; every copy with none given. */
	purge(tags?: readonly string[]): number {
		let n = 0;
		for (const [key, k] of this.#kept)
			if (tags === undefined || k.tags.some((t) => tags.includes(t))) {
				this.#kept.delete(key);
				n++;
			}
		return n;
	}

	/** Drops every copy whose path (with its query) is `path`, or starts with it when `prefix`
	 *  (a CloudFront wildcard invalidation). A key is `<path> <og-key>`, or a key URL. */
	purge_paths(path: string, prefix: boolean): number {
		let n = 0;
		for (const key of this.#kept.keys()) {
			const at = key.startsWith('/')
				? key.split(' ')[0]!
				: ((u) => u.pathname + u.search)(new URL(key));
			if (prefix ? at.startsWith(path) : at === path) {
				this.#kept.delete(key);
				n++;
			}
		}
		return n;
	}

	/** Every key kept now, with its copy. */
	entries(): (readonly [string, Kept])[] {
		return [...this.#kept].filter(([key]) => this.get(key) !== undefined);
	}
}

/** A kept copy as a response. */
export const response_of = (k: Kept): Response =>
	new Response(k.body.length === 0 ? null : k.body.slice(), {
		status: k.status,
		headers: k.headers.map(([n, v]): [string, string] => [n, v])
	});

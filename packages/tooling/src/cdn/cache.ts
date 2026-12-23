/**
 * The one fake CDN: a shared cache between a request and an origin, on a clock the caller owns.
 * No network, no timers and no globals, so the simulator (virtual time), the e2e edge emulators
 * (real HTTP) and unit tests all run the same cache.
 *
 * @packageDocumentation
 */
import { etag_matches, read_directives } from './directives.ts';
import { PROFILES, type Profile, type ProfileName } from './profiles.ts';

/** Whatever answers a request the cache cannot. */
export type Origin = (request: Request) => Promise<Response>;

/**
 * How an answer was come by. `hit`, `stale` and `collapsed` are a stored copy another request
 * filled; `revalidated` is a stored copy the origin just confirmed; `miss` went to the origin;
 * `pass` is a request this cache never keeps (not a GET, or the profile stores nothing).
 */
export type Outcome = 'hit' | 'stale' | 'collapsed' | 'revalidated' | 'miss' | 'pass';

export interface Served {
	readonly response: Response;
	readonly outcome: Outcome;
	/** the headers of the request a stored copy was made for, when one was served */
	readonly made_for: Headers | null;
	/** this cache filled ESI includes into the answer */
	readonly esi: boolean;
}

/** What to throw away: everything, a path (`/a`, `/a?b=1`, or a subtree `/a/*`), or a tag. */
export type PurgeTarget = { all: true } | { path: string } | { tag: string };

export interface CdnOptions {
	/** the cache's clock, in ms */
	now: () => number;
	/** entries kept before the least recently used one is evicted */
	capacity?: number;
	/** ms between a purge being accepted and the copies being gone */
	purge_delay?: number;
	/** response headers a stored copy never replays */
	drop_stored?: readonly string[];
}

interface Entry {
	readonly seq: number;
	readonly path: string;
	readonly status: number;
	readonly headers: readonly (readonly [string, string])[];
	readonly body: Uint8Array<ArrayBuffer>;
	readonly vary: readonly string[];
	readonly varied: readonly string[];
	readonly tags: readonly string[];
	readonly made_for: Headers;
	readonly stored_at: number;
	readonly age: number;
	readonly fresh_until: number;
	readonly revalidate_until: number;
	readonly error_until: number;
}

interface Lifetime {
	readonly ttl: number;
	readonly revalidate: number;
	readonly error: number;
}

const CACHEABLE: ReadonlySet<number> = new Set([
	200, 203, 204, 300, 301, 302, 303, 307, 308, 404, 405, 410, 414, 501
]);
const ORIGIN_ERRORS: ReadonlySet<number> = new Set([500, 502, 503, 504]);
const ESI_ANNOUNCED_RE = /ESI\/1\.0/;
// oxlint-disable-next-line ogygia/one-markup-walk -- an ESI edge matches its own tags in the bytes; it has no HTML parser
const ESI_REMOVE_RE = /<esi:remove>[\s\S]*?<\/esi:remove>/g;
// oxlint-disable-next-line ogygia/one-markup-walk -- the same: the edge's own tag
const ESI_INCLUDE_RE = /<esi:include\s+src="([^"]*)"[^>]*\/>/g;
const ESI_DEPTH = 3;

const list = (value: string | null): string[] =>
	(value ?? '')
		.split(',')
		.map((v) => v.trim())
		.filter(Boolean);

function lifetime_of(profile: Profile, request: Request, response: Response): Lifetime | null {
	if (profile.force_ttl !== null)
		return response.status < 500 && response.status !== 304
			? { ttl: profile.force_ttl, revalidate: 0, error: 0 }
			: null;
	if (!CACHEABLE.has(response.status) || response.headers.has('set-cookie')) return null;
	const vary = list(response.headers.get('vary')).map((h) => h.toLowerCase());
	if (profile.varyMode === 'honours' && vary.includes('*')) return null;
	if (profile.varyMode === 'refuses' && vary.some((h) => h !== 'accept-encoding')) return null;
	const d = read_directives(response.headers, profile.targeted);
	if (d.private || d.no_store) return null;
	if (request.headers.has('authorization') && !d.public && d.s_maxage === null) return null;
	const ttl = d.no_cache ? 0 : (d.s_maxage ?? d.max_age);
	const validator = response.headers.has('etag');
	if (ttl === null) return null;
	const strict = d.no_cache || d.must_revalidate || !profile.stale;
	const revalidate = strict ? 0 : d.stale_while_revalidate;
	const error = strict ? 0 : d.stale_if_error;
	return ttl > 0 || revalidate > 0 || error > 0 || validator ? { ttl, revalidate, error } : null;
}

const body_of = (bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> | null =>
	bytes.length === 0 ? null : bytes.slice();

export class FakeCdn {
	readonly profile: Profile;
	readonly #o: CdnOptions;
	/** by key, least recently used first; each key holds one entry per `Vary` variant */
	readonly #store = new Map<string, Entry[]>();
	/** the keys being fetched, with who waits for each */
	readonly #filling = new Map<string, Array<() => void>>();
	readonly #refreshing = new Set<Entry>();
	readonly #background = new Set<Promise<void>>();
	#purges: Array<{ due: number; seq: number; target: PurgeTarget }> = [];
	#seq = 0;
	#purges_fail = false;
	hits = 0;
	misses = 0;
	/** ESI includes filled so far */
	includes = 0;

	constructor(profile: Profile | ProfileName, options: CdnOptions) {
		this.profile = typeof profile === 'string' ? PROFILES[profile] : profile;
		this.#o = options;
	}

	/** The answer to `request`: a stored copy, or `origin`'s (kept when it may be). */
	async fetch(request: Request, origin: Origin): Promise<Response> {
		return (await this.serve(request, origin)).response;
	}

	/** {@link fetch}, and how the answer was come by. */
	serve(request: Request, origin: Origin): Promise<Served> {
		return this.#serve(request, origin, 0);
	}

	/** Throws copies away, now or after `purge_delay`. False when purges are failing. */
	purge(target: PurgeTarget = { all: true }): boolean {
		if (this.#purges_fail) return false;
		const due = this.#o.now() + (this.#o.purge_delay ?? 0);
		this.#purges.push({ due, seq: this.#seq, target });
		this.#apply_purges();
		return true;
	}

	/** Makes every purge fail (the CDN's API is down) until turned off. */
	fail_purges(failing: boolean): void {
		this.#purges_fail = failing;
	}

	/** The paths stored now. */
	paths(): string[] {
		this.#apply_purges();
		return [...this.#store.values()].flatMap((entries) => entries.map((e) => e.path));
	}

	/** Resolves once every background revalidation started so far has ended. */
	async settled(): Promise<void> {
		while (this.#background.size > 0) await Promise.all(this.#background);
	}

	#apply_purges(): void {
		if (this.#purges.length === 0) return;
		const now = this.#o.now();
		const due = this.#purges.filter((p) => p.due <= now);
		this.#purges = this.#purges.filter((p) => p.due > now);
		for (const { target, seq } of due)
			this.#drop((e) => e.seq <= seq && matches(e, target, this.profile));
	}

	#drop(gone: (e: Entry) => boolean): void {
		for (const [key, entries] of this.#store) {
			const kept = entries.filter((e) => !gone(e));
			if (kept.length === 0) this.#store.delete(key);
			else this.#store.set(key, kept);
		}
	}

	#key(request: Request): string {
		const url = new URL(request.url);
		const { key } = this.profile;
		const headers =
			typeof key === 'object' && 'headers' in key
				? key.headers.map((h) => ` ${request.headers.get(h) ?? ''}`).join('')
				: '';
		return `${url.origin}${url.pathname}${this.profile.query ? url.search : ''}${headers}`;
	}

	#find(key: string, request: Request): Entry | undefined {
		this.#apply_purges();
		const found = this.#store
			.get(key)
			?.find((e) => e.vary.every((h, i) => (request.headers.get(h) ?? '') === e.varied[i]));
		if (found) {
			const entries = this.#store.get(key)!;
			this.#store.delete(key);
			this.#store.set(key, entries);
		}
		return found;
	}

	#put(key: string, entry: Entry): void {
		const others = (this.#store.get(key) ?? []).filter((e) => !same_variant(e, entry));
		this.#store.delete(key);
		this.#store.set(key, [...others, entry]);
		let count = 0;
		for (const entries of this.#store.values()) count += entries.length;
		while (count > (this.#o.capacity ?? Infinity)) {
			const [oldest, entries] = this.#store.entries().next().value!;
			entries.shift();
			if (entries.length === 0) this.#store.delete(oldest);
			count--;
		}
	}

	async #serve(request: Request, origin: Origin, depth: number): Promise<Served> {
		if (!this.profile.stores || request.method !== 'GET') {
			this.misses++;
			return { response: await origin(request), outcome: 'pass', made_for: null, esi: false };
		}
		const key = this.#key(request);
		const now = this.#o.now();
		const entry = this.#find(key, request);
		if (entry && now < entry.fresh_until)
			return this.#from_store(entry, 'hit', request, origin, depth);
		if (entry && now < entry.revalidate_until) {
			this.#refresh(key, entry, request, origin);
			return this.#from_store(entry, 'stale', request, origin, depth);
		}
		const waiting = this.#filling.get(key);
		if (waiting) {
			await new Promise<void>((resolve) => waiting.push(resolve));
			const filled = this.#find(key, request);
			if (filled && this.#o.now() < filled.fresh_until)
				return this.#from_store(filled, 'collapsed', request, origin, depth);
		}
		const leads = this.profile.collapse && !this.#filling.has(key);
		if (leads) this.#filling.set(key, []);
		try {
			return await this.#fill(key, entry, request, origin, depth);
		} finally {
			if (leads) {
				const woken = this.#filling.get(key)!;
				this.#filling.delete(key);
				for (const wake of woken) wake();
			}
		}
	}

	async #fill(
		key: string,
		stale: Entry | undefined,
		request: Request,
		origin: Origin,
		depth: number
	): Promise<Served> {
		const etag = stale && header_of(stale, 'etag');
		let asked = request;
		if (etag) {
			const headers = new Headers(request.headers);
			headers.set('if-none-match', etag);
			asked = new Request(request, { headers });
		}
		let response: Response;
		try {
			response = await origin(asked);
		} catch (failed) {
			if (stale && this.#o.now() < stale.error_until)
				return this.#from_store(stale, 'stale', request, origin, depth);
			throw failed;
		}
		if (stale && ORIGIN_ERRORS.has(response.status) && this.#o.now() < stale.error_until)
			return this.#from_store(stale, 'stale', request, origin, depth);
		if (stale && etag && response.status === 304) {
			const fresh = this.#renewed(key, stale, request, response);
			return this.#from_store(fresh, 'revalidated', request, origin, depth);
		}
		this.misses++;
		const lifetime = lifetime_of(this.profile, request, response);
		if (!lifetime) {
			if (stale && response.status < 500) this.#drop((e) => e === stale);
			return this.#assembled(response, 'miss', null, request, origin, depth);
		}
		const body = new Uint8Array(await response.arrayBuffer());
		this.#put(key, this.#entry(request, response, [...response.headers], body, lifetime));
		const copy = new Response(body_of(body), {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers
		});
		return this.#assembled(copy, 'miss', null, request, origin, depth);
	}

	#entry(
		request: Request,
		response: Response,
		headers: readonly (readonly [string, string])[],
		body: Uint8Array<ArrayBuffer>,
		lifetime: Lifetime
	): Entry {
		const url = new URL(request.url);
		const vary =
			this.profile.varyMode === 'honours'
				? list(response.headers.get('vary')).map((h) => h.toLowerCase())
				: [];
		const now = this.#o.now();
		const age = Number(response.headers.get('age')) || 0;
		const fresh_until = now + Math.max(0, lifetime.ttl - age) * 1000;
		const dropped = new Set(this.#o.drop_stored);
		return {
			seq: ++this.#seq,
			path: `${url.pathname}${this.profile.query ? url.search : ''}`,
			status: response.status,
			headers: headers.filter(([name]) => !dropped.has(name)),
			body,
			vary,
			varied: vary.map((h) => request.headers.get(h) ?? ''),
			tags: this.profile.tags
				? kept_tags(this.profile, response.headers.get(this.profile.tags))
				: [],
			made_for: new Headers(request.headers),
			stored_at: now,
			age,
			fresh_until,
			revalidate_until: fresh_until + lifetime.revalidate * 1000,
			error_until: fresh_until + lifetime.error * 1000
		};
	}

	/** The origin answered 304: the stored bytes live again, under the headers it sent now. */
	#renewed(key: string, stale: Entry, request: Request, not_modified: Response): Entry {
		const headers = new Headers(stale.headers.map(([n, v]): [string, string] => [n, v]));
		headers.delete('age');
		for (const [name, value] of not_modified.headers) headers.set(name, value);
		const response = new Response(null, { status: 200, headers });
		const lifetime = lifetime_of(this.profile, request, response);
		const entry: Entry = {
			...this.#entry(
				request,
				response,
				[...headers],
				stale.body,
				lifetime ?? { ttl: 0, revalidate: 0, error: 0 }
			),
			status: stale.status,
			made_for: stale.made_for
		};
		if (lifetime) this.#put(key, entry);
		else this.#drop((e) => e === stale);
		return entry;
	}

	/** Revalidates a stale copy behind the answer that served it, once at a time. */
	#refresh(key: string, stale: Entry, request: Request, origin: Origin): void {
		if (this.#refreshing.has(stale)) return;
		this.#refreshing.add(stale);
		// oxlint-disable-next-line ogygia/no-silent-failures -- a failed revalidation keeps the stale copy, which is what a CDN does
		const work = this.#fill(key, stale, new Request(request), origin, ESI_DEPTH)
			.then(
				() => {},
				() => {}
			)
			.finally(() => {
				this.#refreshing.delete(stale);
				this.#background.delete(work);
			});
		this.#background.add(work);
	}

	#from_store(
		entry: Entry,
		outcome: Outcome,
		request: Request,
		origin: Origin,
		depth: number
	): Promise<Served> {
		this.hits++;
		const { made_for } = entry;
		const headers = new Headers(entry.headers.map(([n, v]): [string, string] => [n, v]));
		headers.set('age', String(entry.age + Math.floor((this.#o.now() - entry.stored_at) / 1000)));
		const etag = headers.get('etag');
		const asked = request.headers.get('if-none-match');
		if (
			entry.status === 200 &&
			!this.#assembles(headers) &&
			etag &&
			asked &&
			etag_matches(asked, etag)
		) {
			headers.delete('content-length');
			const response = new Response(null, { status: 304, headers });
			return Promise.resolve({ response, outcome, made_for, esi: false });
		}
		const response = new Response(body_of(entry.body), { status: entry.status, headers });
		return this.#assembled(response, outcome, made_for, request, origin, depth);
	}

	#assembles(headers: Headers): boolean {
		return this.profile.esi && ESI_ANNOUNCED_RE.test(headers.get('surrogate-control') ?? '');
	}

	/**
	 * ESI, on every serve: `<esi:remove>` is cut and each `<esi:include>` filled by asking for its
	 * `src` through this cache with the viewer's headers. The stored copy stays the raw shell. The
	 * shell's validators name bytes this viewer never got, so the assembled answer has none.
	 */
	async #assembled(
		response: Response,
		outcome: Outcome,
		made_for: Headers | null,
		request: Request,
		origin: Origin,
		depth: number
	): Promise<Served> {
		if (depth >= ESI_DEPTH || !this.#assembles(response.headers))
			return { response, outcome, made_for, esi: false };
		const shell = (await response.text()).replace(ESI_REMOVE_RE, '');
		const filled = await Promise.all(
			Array.from(shell.matchAll(ESI_INCLUDE_RE), async ([, src]) => {
				this.includes++;
				const headers = new Headers(request.headers);
				headers.delete('if-none-match');
				headers.delete('if-modified-since');
				const url = new URL(src!.replaceAll('&amp;', '&'), request.url);
				try {
					const part = await this.#serve(new Request(url, { headers }), origin, depth + 1);
					return part.response.ok ? await part.response.text() : '';
					// oxlint-disable-next-line ogygia/no-silent-failures -- `onerror="continue"`: a failed include is left out
				} catch {
					return '';
				}
			})
		);
		let next = 0;
		const html = shell.replace(ESI_INCLUDE_RE, () => filled[next++] ?? '');
		const headers = new Headers(response.headers);
		for (const name of ['content-length', 'etag', 'last-modified']) headers.delete(name);
		return {
			response: new Response(html, { status: response.status, headers }),
			outcome,
			made_for,
			esi: true
		};
	}
}

const header_of = (entry: Entry, name: string): string | undefined =>
	entry.headers.find(([n]) => n === name)?.[1];

const same_variant = (a: Entry, b: Entry): boolean =>
	a.vary.length === b.vary.length &&
	a.vary.every((h, i) => h === b.vary[i] && a.varied[i] === b.varied[i]);

/** The tags a copy keeps: those its profile's rules allow (in the alphabet, within the bytes),
 *  up to its count; out of the rules, dropped silently, as the real CDN would. */
function kept_tags(profile: Profile, header: string | null): string[] {
	const rules = profile.tagRules;
	const tags = list(header);
	if (rules === null) return tags;
	const legal = tags.filter(
		(t) => rules.alphabet.test(t) && new TextEncoder().encode(t).length <= rules.maxTagBytes
	);
	return legal.slice(0, rules.max).map((t) => (rules.caseSensitive ? t : t.toLowerCase()));
}

function matches(entry: Entry, target: PurgeTarget, profile: Profile): boolean {
	if ('all' in target) return true;
	if ('tag' in target)
		return entry.tags.includes(
			profile.tagRules?.caseSensitive === false ? target.tag.toLowerCase() : target.tag
		);
	if (!target.path.endsWith('/*')) return entry.path === target.path;
	const root = target.path.slice(0, -2);
	const pathname = entry.path.split('?')[0]!;
	return pathname === root || pathname.startsWith(`${root}/`);
}

/** Caches in a row, the first nearest the visitor, as one thing to ask. */
export function chain(layers: readonly FakeCdn[], origin: Origin): Origin {
	return layers.reduceRight<Origin>(
		(behind, cdn) => (request) => cdn.fetch(request, behind),
		origin
	);
}

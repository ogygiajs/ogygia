/**
 * The Cloudflare Worker's half (§8.1), behind `@ogygia/postrender/edge/cloudflare`. Leaves and nodes live in
 * `caches.default` under synthetic key URLs (the function owns this cache); tags come from origin
 * in `og-tags`; freshness is applied here from `og-edge-cache`, aged once from `read`. Origin is a
 * proxied hostname of the same zone with zone-level Authenticated Origin Pulls: the Worker holds
 * nothing secret.
 *
 * One order per visitor request, owned by `invocation()`: reads first (the page and its holes
 * share one `Reads` budget, and nothing that reads can put); the stitched body streams; at its
 * end the records are written (the page's first, with `n`), and only then, under `waitUntil`
 * registered before the response returned, the puts run fill by fill, each chain root-down then
 * its leaf.
 */
import { clock, random, say } from '@ogygia/machine';
import {
	CLOUDFLARE_BUDGET_RESERVE,
	CLOUDFLARE_MAX_FILL_MS,
	CLOUDFLARE_MAX_INCLUDES,
	CLOUDFLARE_MAX_WALK,
	CLOUDFLARE_REQUEST_BUDGET,
	CUT_TTL_SEC,
	LOG_RECORD_BYTES
} from '../defaults.ts';
import { age_of, remaining } from '../fresh.ts';
import { base64url } from '../hash.ts';
import { line } from '../messages.ts';
import { applyEgress, egressPlan } from './egress.ts';
import { esi, onEnd } from './esi.ts';
import { NO_CACHE, boundKey, edgeKey } from './key.ts';
import { logRecord, normaliseRid, type LogFields } from './record.ts';
import { fetch_edge_request, walk_cookie } from './request.ts';
import { stripInbound } from './strip.ts';
import {
	walk,
	type EdgeHost,
	type EdgeOptions,
	type EdgeRequest,
	type EdgeTrace,
	type EdgeWalk,
	type NodeRead
} from './walk.ts';
import {
	parseBypass,
	parseChain,
	parseEdgeCache,
	readNodeAnswer,
	serializeBypass,
	serializeMember,
	serializeStrip,
	type EdgeCacheField
} from './wire.ts';

export interface WaitUntil {
	waitUntil(p: Promise<unknown>): void;
}

export type CloudflareEdgeOptions = Omit<EdgeOptions, 'maxWalk'> & {
	/** A proxied hostname in this zone with zone-level Authenticated Origin Pulls. No token. */
	origin: string;
	/** Default `CLOUDFLARE_MAX_WALK`. */
	maxWalk?: number;
	header?: boolean;
} & (
		| { esi?: false; endpoint?: never }
		/** `endpoint`: `<base><islands_endpoint()>` of the app: the only path an include may name. */
		| { esi: true; endpoint: string }
	);

/** Running out of the request's Cache API and subrequest budget: a value, never a throw. */
export const OVER: unique symbol = Symbol('over budget');
type Over = typeof OVER;

/** The read half of the budget: matches and fetches, one call each. */
export interface Reads {
	match(url: string): Promise<Response | undefined | Over>;
	fetch(f: () => Promise<Response>, purse?: 'reserve'): Promise<Response | Over>;
}

/** One put (or delete) of a fill. */
type Put = { readonly url: string; readonly res: Response | null };
/** A fill: its chain's node puts (root first) and its leaf put. */
export interface Fill {
	readonly nodes: readonly Put[];
	readonly leaf: Put | null;
}

/** The put half, made only after the reads ended. */
export interface Puts {
	left(): number;
	plan(fills: readonly Fill[]): Put[];
	run(puts: readonly Put[]): Promise<void>;
}

/** The request's one budget: reads may spend all but the reserve; the reserve is the page's one
 *  uncached fetch; puts spend what the reads left. */
export function budget(total: number, reserve: number): { reads: Reads; puts(): Puts } {
	let used = 0;
	const cache = (): Cache =>
		(globalThis as unknown as { caches: { default: Cache } }).caches.default;
	const spend = (purse?: 'reserve'): boolean => {
		const cap = purse === 'reserve' ? total : total - reserve;
		if (used >= cap) return false;
		used++;
		return true;
	};
	return {
		reads: {
			match: async (url) => (spend() ? cache().match(url) : OVER),
			fetch: async (f, purse) => (spend(purse) ? f() : OVER)
		},
		puts: () => ({
			left: () => total - used,
			plan(fills) {
				const out: Put[] = [];
				let room = total - used;
				for (const f of fills) {
					const need = f.nodes.length + (f.leaf ? 1 : 0);
					// per fill, chain first: a leaf whose chain did not fit is never put (#130)
					const nodes = f.nodes.slice(0, room);
					out.push(...nodes);
					room -= nodes.length;
					if (f.leaf && nodes.length === f.nodes.length && room > 0) {
						out.push(f.leaf);
						room--;
					}
					if (need > 0 && room <= 0) break;
				}
				return out;
			},
			async run(puts) {
				for (const p of puts) {
					if (!spend('reserve')) return;
					if (p.res === null) await cache().delete(p.url);
					else await cache().put(p.url, p.res);
				}
			}
		})
	};
}

/** The synthetic cache URL of a key: a cache key only, never sent. */
export function cacheUrl(inbound: Request, key: string): string {
	const url = new URL(inbound.url);
	url.searchParams.append('__og', key);
	return url.toString();
}
/** The cache URL of a node key (`n.…`, bounded). */
export const nodeUrl = (host: string, key: string): string =>
	`https://${host}/__og/node?k=${encodeURIComponent(key)}`;

/** The edge host over the request's reads: node matches through `Reads` only. */
export function cloudflareHost(inbound: Request, reads: Reads): EdgeHost {
	const host = new URL(inbound.url).host;
	return {
		now: clock.wall(),
		random: (n) => base64url(random.bytes(n)),
		nodes: {
			async get(key): Promise<NodeRead> {
				const m = await reads.match(nodeUrl(host, key));
				if (m === OVER || m === undefined) return null;
				return readNodeAnswer(204, (h) => m.headers.get(h));
			}
		}
	};
}

/** FRESH over `og-edge-cache`'s absolute values, aged once from `read=`. */
export function edgeAge(hit: Response, now: number): 'fresh' | 'swr' | 'sie' | 'dead' {
	const f = parseEdgeCache(hit.headers.get('og-edge-cache'));
	if (f === null) return 'dead';
	return age_of({ ttl: f.ttl, swr: f.swr, sie: f.sie }, f.read, f.until, now);
}

/** The forwarded request to origin: stripped inbound, with `og-key`, `og-rid`, `og-strip`, the
 *  walk's cookie, and `x-ogygia-purpose: warm` on a refresh. Never aborted. */
export function toOrigin(
	inbound: Request,
	o: { origin: string; strip?: readonly string[] },
	f: { key: string; rid: string; cookie?: string | undefined; purpose?: 'warm' }
): Promise<Response> {
	const url = new URL(inbound.url);
	const target = new URL(url.pathname + url.search, o.origin);
	const headers = new Headers(inbound.headers);
	headers.set('og-key', f.key);
	if (f.rid) headers.set('og-rid', f.rid);
	headers.set('og-strip', serializeStrip(o.strip ?? []));
	if (f.cookie !== undefined) headers.set('cookie', f.cookie);
	if (f.purpose) headers.set('x-ogygia-purpose', f.purpose);
	// oxlint-disable-next-line ogygia/ports -- the Worker's own fetch to origin; this module runs only in a Worker, where no port is installed
	return globalThis.fetch(
		new Request(target, {
			method: inbound.method,
			headers,
			body: inbound.body,
			redirect: 'manual',
			...(inbound.body === null ? {} : { duplex: 'half' })
		} as RequestInit)
	);
}

/** The include's request: same origin, under `endpoint`, from the stripped inbound request with
 *  the walk's cookie; null otherwise (#132). */
export function includeRequest(
	inbound: Request,
	src: string,
	w: EdgeWalk,
	endpoint: string
): Request | null {
	let url: URL;
	try {
		url = new URL(src, inbound.url);
		// oxlint-disable-next-line ogygia/no-silent-failures -- not a URL: refused, the hole keeps its fallback
	} catch {
		return null;
	}
	const base = new URL(inbound.url);
	const under = endpoint.replace(/\/+$/, '');
	if (url.origin !== base.origin) return null;
	if (url.pathname !== under && !url.pathname.startsWith(`${under}/`)) return null;
	const headers = new Headers(inbound.headers);
	const cookie = walk_cookie(inbound.headers.get('cookie'), w);
	if (cookie !== undefined) headers.set('cookie', cookie);
	return new Request(url, { method: 'GET', headers });
}

/** One read: the walk, its key, how it was served, and the answer (null: none). */
interface Read {
	readonly req: EdgeRequest;
	readonly w: EdgeWalk;
	readonly key: string;
	readonly cache: LogFields['cache'] & string;
	readonly res: Response | null;
	readonly t0: number;
	readonly purpose: string | null;
	readonly ua: string | null;
	readonly a: string | null;
}

const failed = (res: Response): boolean => res.status >= 500;

/** A grant for this target: `og-edge-cache` and `og-key-granted` equal to the key it was read
 *  under. */
const granted_for = (res: Response, key: string): EdgeCacheField | null => {
	if (res.headers.get('og-key-granted') !== key) return null;
	return parseEdgeCache(res.headers.get('og-edge-cache'));
};

/** Where a kept copy holds origin's own `cache-control`: the Cache API reads `cache-control` as the
 *  copy's lifetime, and the browser is sent origin's verdict, never that lifetime (§7.8). */
const ORIGIN_CACHE_CONTROL = 'og-origin-cache-control';

/** A kept copy as the visitor is sent it: origin's own `cache-control` back in place. */
function as_origin_sent(kept: Response): Response {
	const headers = new Headers(kept.headers);
	const own = headers.get(ORIGIN_CACHE_CONTROL);
	headers.delete(ORIGIN_CACHE_CONTROL);
	if (own === null) headers.delete('cache-control');
	else headers.set('cache-control', own);
	return new Response(kept.body, { status: kept.status, statusText: kept.statusText, headers });
}

/** The put response of a granted answer: no Set-Cookie, `cache-control` public for what remains
 *  of its life from `read` (origin's own kept beside it), and `cache-tag` from `og-tags`. */
function put_response(
	res: Response,
	body: ArrayBuffer,
	f: EdgeCacheField,
	now: number
): Response | null {
	const left = remaining({ ttl: f.ttl, swr: f.swr, sie: f.sie }, f.read, f.until, now);
	const keep = left.ttl + left.swr + left.sie;
	if (keep <= 0) return null;
	const headers = new Headers();
	for (const [k, v] of res.headers)
		if (k.toLowerCase() !== 'set-cookie' && k.toLowerCase() !== 'cache-control')
			headers.append(k, v);
	headers.set('cache-control', `public, max-age=${keep}`);
	const own = res.headers.get('cache-control');
	if (own !== null) headers.set(ORIGIN_CACHE_CONTROL, own);
	const tags = res.headers.get('og-tags');
	if (tags) headers.set('cache-tag', tags);
	return new Response(body, { status: res.status, headers });
}

/** The node put of one learned chain node. */
function node_response(read: NodeRead, max_age: number, tags: string | null): Response {
	const headers = new Headers({ 'cache-control': `public, max-age=${max_age}` });
	if (read === 'leaf') headers.set('og-leaf', '1');
	else if (read !== null) {
		headers.set('og-node', '1');
		headers.set(
			'og-vary',
			// oxlint-disable-next-line ogygia/one-markup-walk -- an og-vary member, not HTML: its `x` set to the hash origin taught
			serializeMember(read.name, read.sources).replace(/;x="[^"]*"$/, `;x="${read.hash}"`)
		);
		if (read.bypass.length) headers.set('og-bypass', serializeBypass(read.bypass));
	}
	if (tags) headers.set('cache-tag', tags);
	return new Response(null, { status: 200, headers });
}

/** Reads `res`'s body racing `t0 + maxFillMs`; past it, nothing is stored (#129). The fill: the
 *  chain's nodes from `og-chain` and the leaf when granted under `key`. */
export async function learn(
	res: Response,
	at: string,
	key: string,
	host: string,
	t0: number
): Promise<Fill | null> {
	const deadline = t0 + CLOUDFLARE_MAX_FILL_MS;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<null>((r) => {
		// oxlint-disable-next-line ogygia/ports, ogygia/owned-effects -- the edge runtime's own timer, cleared once the body races it; this module runs only in a Worker
		timer = setTimeout(() => r(null), Math.max(0, deadline - clock.wall()));
	});
	// oxlint-disable-next-line ogygia/no-silent-failures -- a body that fails to read stores nothing; the visitor's response is the original
	const body = await Promise.race([res.arrayBuffer().catch(() => null), late]);
	clearTimeout(timer);
	// (at the deadline itself the second purge may already have gone: a fill that old is not kept)
	if (body === null || clock.wall() >= deadline) {
		// oxlint-disable-next-line ogygia/no-silent-failures -- cancelling a body already read or broken has nothing left to report
		void res.body?.cancel().catch(() => undefined);
		return null;
	}
	const now = clock.wall();
	const grant = granted_for(res, key);
	const chain = parseChain(
		res.headers.get('og-chain') ?? '',
		parseBypass(res.headers.get('og-bypass'))
	);
	const node_age = grant
		? Math.max(1, remaining(grant, grant.read, grant.until, now).ttl)
		: CUT_TTL_SEC;
	const tags = grant ? res.headers.get('og-tags') : null;
	const nodes: Put[] = [];
	if (chain) {
		for (const n of chain.nodes)
			nodes.push({
				url: nodeUrl(host, await boundKey(n.key)),
				res: node_response(n.node, node_age, tags)
			});
		nodes.push({
			url: nodeUrl(host, await boundKey(chain.leaf)),
			res: node_response('leaf', node_age, tags)
		});
	}
	let leaf: Put | null = null;
	if (res.status === 404 || res.status === 410) leaf = { url: at, res: null };
	else if (grant) {
		const r = put_response(res, body, grant, now);
		if (r) leaf = { url: at, res: r };
	}
	if (nodes.length === 0 && leaf === null) return null;
	return { nodes, leaf };
}

/** A record's fields when no read happened (the walk threw). */
const NO_READ = { depth: 0, vid: null, a: null, key: null, error: null } as const;

function fields(r: Read): Omit<LogFields, 'rid' | 'kind'> {
	return {
		cache: r.cache,
		depth: r.w.walk.length,
		vid: r.w.vid?.consented ? r.w.vid.value : null,
		purpose: r.purpose,
		a: r.w.usedEntry ? r.a : null,
		key: r.key,
		error:
			r.res && r.key !== NO_CACHE && egressPlan(r.res, r.w, r.key).error ? 'key_ignored' : null,
		path: r.req.path,
		...(r.res ? { status: r.res.status } : {}),
		ua: r.ua,
		at: r.t0
	};
}

type HoleOf = { readonly rid: string; record(f: Omit<LogFields, 'rid' | 'kind'>): void };

interface Invocation {
	readonly reads: Reads;
	last(f: () => Promise<Response>): Promise<Response | null>;
	hole(n: number): HoleOf | null;
	fill(f: Promise<Fill | null>): void;
	end(res: Response, page: Omit<LogFields, 'rid' | 'kind'>): Response;
}

function edge_trace(first: LogFields, host: string): EdgeTrace {
	return {
		host,
		path: first.path ?? '',
		rid: first.rid,
		cache: first.cache ?? 'error',
		depth: first.depth,
		why:
			first.error === 'throw' || first.error === 'key_ignored' || first.error === 'strip_conflict'
				? first.error
				: 'leaf',
		granted: null,
		minted: false,
		ms: clock.wall() - (first.at ?? clock.wall())
	};
}

/** The one owner of a visitor request's order (#115, #116, #124, #129, #130, #140). */
function invocation(
	ctx: WaitUntil,
	rid: string,
	host: string,
	observe: EdgeOptions['observe']
): Invocation {
	const b = budget(CLOUDFLARE_REQUEST_BUDGET, CLOUDFLARE_BUDGET_RESERVE);
	const holes: LogFields[] = [];
	const fills: Promise<Fill | null>[] = [];
	return {
		reads: b.reads,
		last: (f) =>
			// oxlint-disable-next-line ogygia/no-silent-failures -- a failed last fetch is answered with a 502 by the caller
			b.reads.fetch(f, 'reserve').then(
				(r) => (r === OVER ? null : r),
				() => null
			),
		hole: (n) =>
			n < CLOUDFLARE_MAX_INCLUDES
				? {
						rid: `${rid}.i${n}`,
						record: (f) => {
							holes.push({ ...f, rid: `${rid}.i${n}`, kind: 'hole' });
						}
					}
				: null,
		// oxlint-disable-next-line ogygia/no-silent-failures -- a fill that fails stores nothing; the visitor's response is already sent
		fill: (f) => void fills.push(f.catch(() => null)),
		end(res, page) {
			let ended!: (e: { readonly first: LogFields; readonly puts: Puts }) => void;
			// registered now, while the handler runs (#140)
			ctx.waitUntil(
				new Promise<{ readonly first: LogFields; readonly puts: Puts }>((r) => (ended = r))
					.then(async ({ first, puts }) => {
						const all = await Promise.all(fills);
						await puts.run(puts.plan(all.filter((f): f is Fill => f !== null)));
						if (observe)
							await Promise.resolve()
								.then(() => observe(edge_trace(first, host)))
								.catch((e) => console.error(line('postrender_observe_failed'), e));
					})
					.catch((e) => console.error(line('postrender_edge_failed'), e))
			);
			return onEnd(res, (how) => {
				const puts = b.puts();
				const over = puts.left() < fills.length * (CLOUDFLARE_MAX_WALK + 1);
				let error: LogFields['error'] = page.error ?? null;
				if (error === null && how === 'left') error = 'left';
				if (error === null && over) error = 'budget';
				const first: LogFields = { ...page, rid, kind: 'page', n: holes.length, error };
				for (const f of [first, ...holes]) console.log(logRecord(f, LOG_RECORD_BYTES.cloudflare));
				ended({ first, puts });
			});
		}
	};
}

const WORKERS_DEV_RE = /\.workers\.dev$/;
const SAID = say({ max: 1 });

export function cloudflare(o: CloudflareEdgeOptions): {
	fetch(request: Request, env: unknown, ctx: WaitUntil): Promise<Response>;
} {
	const maxWalk = o.maxWalk ?? CLOUDFLARE_MAX_WALK;
	const opts: EdgeOptions = { ...o, maxWalk };

	/** One read of a page or a hole: the walk, the leaf, at most one origin fetch. */
	async function read(inbound: Request, rid: string, inv: Invocation): Promise<Read> {
		const t0 = clock.wall();
		const req = fetch_edge_request(inbound);
		const host = cloudflareHost(inbound, inv.reads);
		const base = {
			req,
			t0,
			purpose: inbound.headers.get('sec-purpose'),
			ua: inbound.headers.get('user-agent'),
			a: req.cookie('og-a') ?? null
		};
		const forward = (
			key: string,
			cookie: string | undefined,
			purpose?: 'warm'
		): Promise<Response | null> =>
			// oxlint-disable-next-line ogygia/no-silent-failures -- a failed origin fetch is answered by the caller (stale-if-error, else a 502)
			inv.reads
				.fetch(() => toOrigin(inbound, o, { key, rid, cookie, ...(purpose ? { purpose } : {}) }))
				.then(
					(r) => (r === OVER ? null : r),
					() => null
				);
		const w = await walk(req, host, opts);
		const cookie = walk_cookie(inbound.headers.get('cookie'), w);
		if (w.bypass)
			return { ...base, w, key: NO_CACHE, cache: 'bypass', res: await forward(NO_CACHE, cookie) };
		const key = await boundKey(edgeKey('l', req.resource, w.walk, w.hashes));
		const at = cacheUrl(inbound, key);
		const m = await inv.reads.match(at);
		const hit = m === OVER ? undefined : m;
		const age = hit ? edgeAge(hit, host.now) : 'dead';
		if (hit && age === 'fresh') return { ...base, w, key, cache: 'hit', res: as_origin_sent(hit) };
		const origin_host = new URL(inbound.url).host;
		if (hit && age === 'swr') {
			const t1 = clock.wall();
			inv.fill(
				forward(key, cookie, 'warm').then((r) => (r ? learn(r, at, key, origin_host, t1) : null))
			);
			return { ...base, w, key, cache: 'stale', res: as_origin_sent(hit) };
		}
		const res = await forward(key, cookie);
		if (hit && age === 'sie' && (res === null || failed(res)))
			return { ...base, w, key, cache: 'stale', res: as_origin_sent(hit) };
		if (res !== null) inv.fill(learn(res.clone(), at, key, origin_host, t0));
		return { ...base, w, key, cache: res === null ? 'error' : 'origin', res };
	}

	async function hole(
		inbound: Request,
		src: string,
		n: number,
		w: EdgeWalk,
		inv: Invocation
	): Promise<Response | null> {
		const h = inv.hole(n);
		if (h === null) return null;
		const ask = o.esi ? includeRequest(inbound, src, w, o.endpoint) : null;
		if (ask === null) {
			h.record({ ...NO_READ, cache: 'error', error: 'include_refused' });
			return null;
		}
		// oxlint-disable-next-line ogygia/no-silent-failures -- a hole whose read throws keeps its fallback and is recorded as `throw`
		const r = await read(ask, h.rid, inv).catch(() => null);
		h.record(r === null ? { ...NO_READ, cache: 'error', error: 'throw' } : fields(r));
		if (
			r === null ||
			r.res === null ||
			r.cache === 'error' ||
			r.res.status < 200 ||
			r.res.status >= 300
		)
			return null;
		return applyEgress(r.res, egressPlan(r.res, r.w, r.key), r.w);
	}

	return {
		async fetch(request, _env, ctx) {
			const inbound = stripInbound(request, o.strip ?? []);
			const rid = normaliseRid(request.headers.get('cf-ray') ?? '');
			const host = new URL(inbound.url).host;
			if (WORKERS_DEV_RE.test(host)) {
				SAID.once('workers.dev', () => console.error(line('postrender_edge_cache_unavailable')));
				return toOrigin(inbound, o, { key: NO_CACHE, rid });
			}
			const inv = invocation(ctx, rid, host, o.observe);
			if (inbound.method !== 'GET' && inbound.method !== 'HEAD')
				return (
					(await inv.last(() => toOrigin(inbound, o, { key: NO_CACHE, rid }))) ??
					new Response(null, { status: 502 })
				);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a page read that throws is forwarded as a bypass and recorded as `throw`
			const r = await read(inbound, rid, inv).catch(() => null);
			const res =
				r?.res ??
				(await inv.last(() =>
					toOrigin(inbound, o, {
						key: NO_CACHE,
						rid,
						cookie: r ? walk_cookie(inbound.headers.get('cookie'), r.w) : undefined
					})
				)) ??
				new Response(null, { status: 502 });
			const out = applyEgress(res, egressPlan(res, r?.w ?? null, r?.key ?? NO_CACHE), r?.w ?? null);
			const body =
				o.esi && r !== null ? esi(out, (src, n) => hole(inbound, src, n, r.w, inv)) : out;
			return inv.end(body, r === null ? { ...NO_READ, cache: 'error', error: 'throw' } : fields(r));
		}
	};
}

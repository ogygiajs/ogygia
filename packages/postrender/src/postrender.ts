/**
 * `postrender({...})` (§3.1, §4, §29.7): the page store as core's `PostrenderPlugin`. It is policy
 * over one vary store, `app.stores.open({ name: 'postrender', backend, ttl })`: the lookup in the
 * `page` stage (hit, open, alone), the write and the grant in the `response` stage (core's verdict
 * writes every header; the page store never writes `cache-control`), and every evict fanned out to
 * the regions, the bus, the edges and the peers through the store's `evicted` hook.
 *
 * "No tier serves a page fresh past the time its render read its data plus `ttl`, however many
 * caches are stacked."
 * "A stale-if-error copy is served only when the render it stands in for failed."
 * "Stale-while-revalidate goes only to an edge whose background refreshes origin can tell from
 * visitors."
 */
import { dev, version } from '$app/env';
import {
	clock,
	flights,
	random,
	outbox,
	queue,
	say,
	scope,
	STALE,
	type Flights,
	type Outbox,
	type Queue,
	type Scope
} from '@ogygia/machine';
import type {
	EvictSel,
	PersistLine,
	PostrenderPlugin,
	RequestContext,
	RequestFacts,
	ServerApp,
	Ticket,
	VaryEntry,
	VaryOwner,
	VaryStore,
	Walk
} from '@ogygia/core/plugin';
import { sourceTag } from '@ogygia/core/plugin/utils';
import {
	BACKGROUND_RENDERS,
	CHECK_INTERVAL_MS,
	CUT_TTL_SEC,
	DEFAULT_APP_NAME,
	DEFAULT_DEPLOY_DRAIN_MS,
	DEFAULT_MEMORY_BYTES,
	FRESH_COOKIE_MAX,
	FRESH_COOKIE_SLACK_SEC,
	REFRESH_LEASE_SEC,
	REGION_POLICY,
	SAY_MAX,
	SNAPSHOT_MAX_LEAVES,
	UNPROVEN_SAY_INTERVAL_MS
} from './defaults.ts';
import { deploy, written_key, type Deploy, type SnapshotLeaf } from './deploy.ts';
import { NO_CACHE, normalize_prefix, parseKey, resourceKey, store_key } from './edge/key.ts';
import { entry_response, page_entry, shared_headers, stored_body } from './entry.ts';
import { age_of, FRESH, grant_life, remaining, resolve_fresh, type Age } from './fresh.ts';
import { fnv1a64 } from './hash.ts';
import { memory } from './backends/memory.ts';
import { LOCAL_EVICT } from './backends/tiered.ts';
import { OgygiaError, warn, type RefusalCode } from './messages.ts';
import { page_backend, type Asker } from './page-backend.ts';
import { purger, type EdgeEvict, type Purger } from './purge.ts';
import { method_of, REQUEST, type RequestInput, type RequestPlan } from './request.ts';
import { permanent_redirect, refused_after_body, refused_before_body } from './refuse.ts';
import { ROUTE_OFF, route_policy, route_problem, type RoutePolicy } from './route.ts';
import { esi_rewrite, stitch_html, stitch_modes } from './stitch.ts';
import {
	app_tag,
	build_tag,
	edge_tag,
	fit_tags,
	host_tag,
	prefix_depth,
	prefix_tag,
	prefix_tags,
	resource_tag,
	tag_budget,
	valid_app_name,
	vary_tag
} from './tags.ts';
import {
	settled_ms,
	type Backend,
	type Bus,
	type EdgeCheck,
	type EdgeProof,
	type EdgeProven,
	type EdgeTarget,
	type Freshness,
	type PageEntry,
	type Resource,
	type ViewDrop
} from './types.ts';

// ── the public types (§3.1–§3.6) ─────────────────────────────────────────────────────────────

/** A remote `query`'s policy (§17.7), keyed by the function itself. */
export type RemoteQuery = ((arg: never) => unknown) & {
	readonly __?: { readonly id?: string; readonly type?: string };
};
export interface RemotePolicy {
	readonly fn: RemoteQuery;
	readonly keep: true | 'with-credentials';
	readonly fresh?: Freshness;
}

export interface PostrenderOptions {
	/** Names this app in tags (`og.o.<name>`), the bus channel and KVS keys. Default
	 *  `DEFAULT_APP_NAME`. */
	name?: string;
	/** Where origin keeps nodes and leaves. Default `memory({ maxBytes: DEFAULT_MEMORY_BYTES })`. */
	backend?: Backend;
	/** Further regions' backends: evictions reach each one; reads and writes use `backend`. */
	regions?: readonly Backend[];
	/** Tells every origin process of an eviction, for in-process tiers. */
	bus?: Bus;
	/** App-wide freshness. A route narrows `ttl` and `sie`, and may set `swr` freely. */
	fresh?: Freshness;
	/** Which routes keep pages when the route says nothing. Default `'all'`. */
	routes?: 'all' | 'opt-in';
	/** Remote queries that may be kept (§17.7). */
	remote?: readonly RemotePolicy[];
	/** Background renders (swr refreshes and `warm`) at once per process. Default
	 *  `BACKGROUND_RENDERS`. */
	refreshConcurrency?: number;
	/** The CDNs in front of origin. */
	edges?: readonly EdgeTarget[];
	/** The edge proof (§10). Required whenever `edges` is non-empty, in every mode. */
	edgeOrigin?: EdgeProof;
	/** After a deploy, `og.b.<previous>` is purged again after this many ms. Default
	 *  `DEFAULT_DEPLOY_DRAIN_MS`; never below `settledMs`. */
	deployDrainMs?: number;
	/** Where traces go. Called after the answer, never awaited. */
	observe?: (trace: PostrenderTrace) => void;
	/** The response header `x-ogygia-postrender` in production. Default false (always on in dev). */
	header?: boolean;
	/** Further cap on tags per object. */
	maxTags?: number;
	/** The grant's TTL when only optional tags were cut. Default `CUT_TTL_SEC`. */
	cutTtl?: number;
}

export type SourceFn = (...args: never[]) => unknown;
type Only<T, All extends PropertyKey> = T & { readonly [K in Exclude<All, keyof T>]?: never };
type EvictKeys = 'path' | 'prefix' | 'host' | 'source' | 'args' | 'tags' | 'varies' | 'build';
export type Evict<F extends SourceFn = SourceFn> =
	| Only<{ path: string; host?: string }, EvictKeys>
	| Only<{ prefix: string; host?: string }, EvictKeys>
	| Only<{ host: string }, EvictKeys>
	| Only<{ source: F; args: Parameters<F> }, EvictKeys>
	| Only<{ tags: readonly string[] }, EvictKeys>
	| Only<{ varies: readonly string[] }, EvictKeys>
	| Only<{ build: string }, EvictKeys>
	| 'all';

export interface EvictOptions {
	/** `'regions'`: settle after every region evicted or gave up. Default `'origin'`. */
	wait?: 'origin' | 'regions';
}

export interface Evicted {
	readonly resources: number;
	readonly failed: readonly {
		where: 'origin' | 'region' | 'edge' | 'nodes' | 'peers';
		name: string;
		error: unknown;
	}[];
	readonly partial?: { where: 'edge'; name: string; code: 'postrender_prefix_purge_partial' };
}

export type BypassCode =
	| 'method'
	| 'kind'
	| 'query'
	| 'private'
	| 'building'
	| 'route_off'
	| 'bypass_cookie'
	| 'dev'
	| 'node';

export interface PostrenderTrace {
	readonly route: string;
	readonly resource: Resource;
	readonly outcome:
		| 'hit'
		| 'stale-swr'
		| 'stale-sie'
		| 'join'
		| 'stored'
		| 'node'
		| 'refused'
		| 'bypass'
		| 'not-stored'
		| 'error';
	readonly code: RefusalCode | BypassCode | null;
	readonly vary?: string;
	readonly walk: readonly (readonly [name: string, value: string | null])[];
	readonly edge: {
		key: 'covers' | 'not-covered' | 'absent' | 'unproven';
		vary?: string;
		proof?: EdgeProven;
	} | null;
	readonly grant: { sMaxage: number; swr: number; sie: number; tags: number; cut: number } | null;
	readonly persisted: readonly string[];
	readonly ms: { lookup: number; render: number | null; write: number | null };
}

export interface Explained {
	readonly resource: Resource;
	readonly walk: readonly (readonly [name: string, value: string | null])[];
	readonly endsAt: 'leaf' | 'node' | 'miss' | 'unknown';
	readonly fresh: 'fresh' | 'stale-swr' | 'stale-sie' | 'expired' | null;
	readonly age: number | null;
	readonly etag: string | null;
	readonly edge: {
		key: string;
		publicAtEdge: boolean;
		why?: RefusalCode;
		tags: readonly string[];
	} | null;
	readonly unknown: readonly string[];
}

export interface LogBatch {
	readonly target: string;
	readonly lines: readonly string[];
}
export interface ViewsIngested {
	readonly lines: number;
	readonly records: number;
	readonly exposed: number;
	readonly dropped: Readonly<Partial<Record<ViewDrop, number>>>;
	readonly lost: number;
}
export interface ViewsStats extends ViewsIngested {
	readonly matched: number | null;
	readonly lastAt: number | null;
}
export interface PostrenderStats {
	readonly routes: Readonly<
		Record<
			string,
			{
				readonly outcomes: Readonly<Record<PostrenderTrace['outcome'], number>>;
				readonly refused: Readonly<Partial<Record<RefusalCode, number>>>;
			}
		>
	>;
	readonly store: {
		readonly entries: number;
		readonly bytes: number;
		readonly moved: number;
	} | null;
	readonly purges: Readonly<
		Record<string, { readonly queued: number; readonly sent: number; readonly failed: number }>
	>;
	readonly published: Readonly<Record<string, { readonly bytes: number; readonly keys: number }>>;
	readonly views: Readonly<Record<string, ViewsStats>>;
}
export interface ProbeOptions {
	readonly url: string;
	readonly variants: readonly [RequestInit, RequestInit];
	readonly origin?: string;
	readonly fetch?: typeof fetch;
	readonly signal?: AbortSignal;
}
export interface ProbeReport {
	readonly ok: boolean;
	readonly checks: readonly {
		readonly target: string;
		readonly check:
			| 'keys-on-og-key'
			| 'tag-purge'
			| 'edge-proof'
			| 'config'
			| 'vary-og-key'
			| 'set-cookie-pass'
			| 'zone-cache-bypassed'
			| 'grant-field-honoured'
			| 'log-record';
		readonly ok: boolean | 'skipped';
		readonly detail?: string;
	}[];
}
export interface WarmPlan {
	readonly from: readonly string[] | 'previous-build';
	readonly walks?: 'empty' | 'known';
	readonly host?: string;
	readonly concurrency?: number;
	readonly signal?: AbortSignal;
}
export interface Warmed {
	readonly rendered: number;
	readonly skipped: readonly { readonly path: string; readonly why: string }[];
}

export interface Postrender extends PostrenderPlugin {
	evict<F extends SourceFn>(sel: Evict<F>, o?: EvictOptions): Promise<Evicted>;
	warm(plan: WarmPlan): Promise<Warmed>;
	explain(request: Request, o?: { owners?: 'carried' | 'all' }): Promise<Explained>;
	stats(): PostrenderStats;
	probe(o: ProbeOptions): Promise<ProbeReport>;
	views(batch: LogBatch): Promise<ViewsIngested>;
}

// ── named constants ──────────────────────────────────────────────────────────────────────────

/** The header a refresh the page store makes carries, with this process's token: only its own
 *  refresh renders past a leaf still served stale to visitors. */
export const REFRESH_HEADER = 'x-ogygia-refresh';
/** The debug header (§18.1, §18.3): one short token. */
export const TRACE_HEADER = 'x-ogygia-postrender';
/** The vary store's name: the region render cache and the peer-doc cache have their own. */
export const STORE_NAME = 'postrender';
/** The page store's own owner (`og-fresh`, §13.5): its cookie is never a credential. */
export const FRESH_OWNER_PREFIX = 'postrender:';
export const FRESH_COOKIE = 'og-fresh';
/** A process merges the leaves it wrote into its build's list at most this often: the list the
 *  deploy check snapshots (§14.1). One write per minute per process, never one per page. */
export const WRITTEN_FLUSH_MS = 60_000;

type Form = 'document' | 'data' | 'answer' | 'remote';
/** Who started an evict. */
type Started = Evict | 'inbound' | 'deploy';

/** The rigs' and tests' reach into one store (not exported from the package). */
export const INTERNALS: unique symbol = Symbol.for('ogygia.postrender.internals');
export interface Internals {
	readonly purger: () => Purger | null;
	/** Ends the store: its vary store, its timers and its outboxes. */
	close(): void;
}
type Outcome = PostrenderTrace['outcome'];

/** One request, as the page store sees it. */
interface RequestState {
	plan: RequestPlan | null;
	policy: RoutePolicy;
	fresh: Required<Freshness>;
	form: Form;
	resource: Resource | null;
	path: string;
	ticket: Ticket<PageEntry> | null;
	walk: Walk;
	read: number;
	/** The visitor left while the lookup waited (#151): nothing further. */
	left: boolean;
	outcome: Outcome | null;
	code: RefusalCode | BypassCode | null;
	vary: string | undefined;
	proof: EdgeProven | null;
	grant: PostrenderTrace['grant'];
	ms: { lookup: number; render: number | null; write: number | null; at: number };
}

const new_state = (): RequestState => ({
	plan: null,
	policy: ROUTE_OFF,
	fresh: { ttl: 0, swr: 0, sie: 0 },
	form: 'document',
	resource: null,
	path: '/',
	ticket: null,
	walk: [],
	read: 0,
	left: false,
	outcome: null,
	code: null,
	vary: undefined,
	proof: null,
	grant: null,
	ms: { lookup: 0, render: null, write: null, at: 0 }
});

type Ctx = RequestContext<unknown, RequestState>;

const OUTCOMES: readonly Outcome[] = [
	'hit',
	'stale-swr',
	'stale-sie',
	'join',
	'stored',
	'node',
	'refused',
	'bypass',
	'not-stored',
	'error'
];

/** The path part of a resource id (before its listed query or its form). */
const path_of_id = (id: string): string => id.replace(/[?#].*$/, '');

export function postrender(options: PostrenderOptions = {}): Postrender {
	const name = options.name ?? DEFAULT_APP_NAME;
	if (!valid_app_name(name)) throw new OgygiaError('postrender_name_invalid', { name });
	const backend: Backend = options.backend ?? memory({ maxBytes: DEFAULT_MEMORY_BYTES });
	const edges = options.edges ?? [];
	const proof = options.edgeOrigin;
	if (edges.length > 0) {
		if (proof === undefined || proof.pins.length === 0)
			throw new OgygiaError('postrender_edge_origin_open');
		if (!backend.caps.shared && options.bus === undefined)
			throw new OgygiaError('postrender_edges_without_shared_store');
	}
	if (LOCAL_EVICT in backend && backend.caps.shared && options.bus === undefined)
		warn('postrender_memory_tier_without_bus', {});
	const cut_ttl = options.cutTtl ?? CUT_TTL_SEC;
	const routes = options.routes ?? 'all';
	const settled = Math.max(0, ...edges.map((e) => settled_ms(e, backend)));
	const drain_ms = Math.max(options.deployDrainMs ?? DEFAULT_DEPLOY_DRAIN_MS, settled);
	const budget = tag_budget(edges, options.maxTags);
	const show_header = dev || options.header === true;
	/** This process's refresh token: a request that carries it is the page store's own. */
	const token = random.uuid();
	const said = say({ max: SAY_MAX });
	const BUILD_TAG = build_tag(version);

	// what lives as long as the store: made at setup, closed at a reload
	let life: Scope = scope();
	let app: ServerApp<unknown> | null = null;
	let store: VaryStore<PageEntry> | null = null;
	let purges: Purger | null = null;
	let regions: Outbox<{ region: number; sel: Parameters<Backend['evict']>[0] }> | null = null;
	let refreshes: Queue<() => Promise<void>> | null = null;
	let refreshing_keys: Flights<string, void> | null = null;
	/** Kit's `event.fetch` of the latest request: how a refresh or a warm render reaches the app. */
	let fetch_via: typeof fetch | null = null;
	/** Each edge target's config check: grants to it wait for `ok`. */
	const checked = new Map<string, EdgeCheck | null>(
		edges.map((e) => [e.name, e.check ? null : { ok: true }])
	);
	/** Requests the page store made itself (a refresh), by their facts. */
	const own_refresh = new WeakSet<RequestFacts>();
	/** A stale leaf a request renders past, kept for a failed render (`stale-sie`). */
	const stale_of = new WeakMap<RequestFacts, VaryEntry<PageEntry> & { kind: 'leaf' }>();
	/** A clearing write's page, for its `og-fresh` line (§13.5). */
	const cleared = new WeakMap<Request, string>();
	/** Evicts this store started, by the selector core is handed back in `evicted`: the app's, an
	 *  inbound thaw's (never announced), or the deploy check's (it purges and announces itself). */
	const mine = new WeakMap<EvictSel, Started>();
	/** An evict that waits for the regions hears each region's send as it is queued. */
	const region_heard = new WeakMap<EvictSel, (sent: Promise<boolean>) => void>();
	/** Leaves written since the last merge into the build's list (§14.1). */
	const written = new Map<string, SnapshotLeaf>();
	let flushed_at = 0;
	const counts = new Map<
		string,
		{ outcomes: Record<Outcome, number>; refused: Partial<Record<RefusalCode, number>> }
	>();
	let last_unproven = -Infinity;

	const deploys: Deploy = deploy({
		meta: backend.meta,
		max_value_bytes: backend.caps.maxValueBytes,
		leaves: (build) => build_leaves(build),
		evict: async (build) => {
			const s = need_store();
			const sel = { tags: [build_tag(build)] } as const;
			mine.set(sel, 'deploy');
			await s.evict(sel);
		},
		purge: (build) => {
			// (queued, never sent here: each send's failure is said by its outbox's give-up)
			// oxlint-disable-next-line ogygia/no-silent-failures -- `purge` resolves once queued and never rejects
			void purges?.purge({ build }, { drainMs: drain_ms });
		}
	});

	/** The leaves of `build` the backend still holds, hottest first (its written list, each still
	 *  indexed). */
	async function build_leaves(build: string): Promise<SnapshotLeaf[]> {
		const raw = await backend.meta.get(written_key(build));
		const list = raw === null ? [] : (JSON.parse(raw) as SnapshotLeaf[]);
		if (backend.keys === undefined) return list.slice(0, SNAPSHOT_MAX_LEAVES);
		const out: SnapshotLeaf[] = [];
		for (const leaf of list) {
			if (out.length >= SNAPSHOT_MAX_LEAVES) {
				warn('postrender_snapshot_capped', { max: SNAPSHOT_MAX_LEAVES });
				break;
			}
			for await (const _ of backend.keys(leaf.id)) {
				out.push(leaf);
				break;
			}
		}
		return out;
	}

	/** Merges this process's written leaves into its build's list, at most once a minute. */
	function note_written(resource: Resource): void {
		written.set(`${resource.kind}\0${resource.host}\0${resource.id}`, resource);
		const now = clock.mono();
		if (now - flushed_at < WRITTEN_FLUSH_MS) return;
		flushed_at = now;
		const batch = [...written.values()];
		written.clear();
		const merge = async () => {
			const key = written_key(version);
			const raw = await backend.meta.get(key);
			const had = raw === null ? [] : (JSON.parse(raw) as SnapshotLeaf[]);
			const seen = new Set(batch.map((r) => `${r.kind}\0${r.host}\0${r.id}`));
			const all = [...batch, ...had.filter((r) => !seen.has(`${r.kind}\0${r.host}\0${r.id}`))];
			await backend.meta.put(key, JSON.stringify(all.slice(0, SNAPSHOT_MAX_LEAVES)), {
				ttl: 30 * 24 * 3600
			});
		};
		app?.keepAlive(
			merge().catch((e) =>
				said.once('written', () =>
					warn('postrender_store_failed', { backend: backend.name, op: 'meta' }, e)
				)
			)
		);
	}

	function need_store(): VaryStore<PageEntry> {
		if (store === null) throw new OgygiaError('postrender_not_wired');
		return store;
	}

	const asker = (): Asker => {
		const facts = app?.current() ?? null;
		if (facts === null) return null;
		return own_refresh.has(facts) ? 'refresh' : 'visitor';
	};

	const view = page_backend(backend, {
		now: () => clock.wall(),
		asker,
		build_tag: BUILD_TAG,
		stale: (e) => {
			const facts = app?.current() ?? null;
			if (facts !== null) stale_of.set(facts, e);
		}
	});

	/** The store's lifetime for a leaf, ms: its whole window, so the stale windows exist in the
	 *  store; a render that has already outlived its `ttl` is spent (core says
	 *  `render_outlived_ttl` and keeps nothing). */
	const store_ttl = (e: PageEntry): number => {
		const { ttl, swr, sie } = e.fresh;
		if (clock.wall() - e.read >= ttl * 1000) return ttl * 1000;
		return (ttl + swr + sie) * 1000;
	};

	// ── evictions fan out ──────────────────────────────────────────────────────────────────

	/** What one evict reaches beyond origin: regions, the bus, the edges, the peers. */
	async function fan_out(sel: Started, core: EvictSel, ids: readonly Resource[]) {
		const heard = region_heard.get(core);
		for (let i = 0; i < (options.regions ?? []).length; i++)
			if (regions !== null) {
				const sent = regions.put({ region: i, sel: backend_sel(core, ids) });
				heard?.(sent);
			}
		if (options.bus !== undefined) {
			const msg = 'resource' in core || ids.length > 0 ? JSON.stringify(ids.map((r) => r.id)) : '*';
			options.bus
				.publish(msg)
				.catch((e) =>
					said.once('bus', () =>
						warn('postrender_store_failed', { backend: 'bus', op: 'publish' }, e)
					)
				);
		}
		if (sel === 'deploy') return;
		const edge = edge_evict_of(sel, core, ids);
		if (edge !== null) await purges?.purge(edge);
		const thaw = thaw_of(sel, core);
		if (thaw !== null && app !== null) await app.notify.invalidated(thaw);
	}

	function backend_sel(core: EvictSel, ids: readonly Resource[]): Parameters<Backend['evict']>[0] {
		if ('resource' in core) return { ids: [core.resource.id] };
		if ('prefix' in core) return { idPrefix: core.prefix };
		if ('tags' in core) return { tags: core.tags };
		if ('varies' in core) return { tags: core.varies.map(vary_tag) };
		return { ids: ids.map((r) => r.id) };
	}

	function edge_evict_of(
		sel: Exclude<Started, 'deploy'>,
		core: EvictSel,
		ids: readonly Resource[]
	): EdgeEvict | null {
		if (edges.length === 0) return null;
		const hosts = (fallback: string | undefined) =>
			fallback !== undefined ? [fallback] : [...new Set(ids.map((r) => r.host))];
		if (sel === 'all') return { all: name };
		if (sel !== 'inbound') {
			if ('path' in sel && sel.path !== undefined)
				return { path: store_key(sel.path), hosts: hosts(sel.host) };
			if ('prefix' in sel && sel.prefix !== undefined)
				return {
					prefix: sel.prefix,
					host: sel.host ?? ids[0]?.host ?? '',
					resources: ids.map((r) => ({ host: r.host, path: path_of_id(r.id) }))
				};
			if ('host' in sel && sel.host !== undefined) return { host: sel.host };
			if ('build' in sel && sel.build !== undefined) return { build: sel.build };
			if ('varies' in sel && sel.varies !== undefined) return { varies: sel.varies };
		}
		if ('resource' in core)
			return { path: path_of_id(core.resource.id), hosts: [core.resource.host] };
		if ('varies' in core) return { varies: core.varies };
		if ('tags' in core) return { tags: core.tags };
		return {
			prefix: core.prefix,
			host: ids[0]?.host ?? '',
			resources: ids.map((r) => ({ host: r.host, path: path_of_id(r.id) }))
		};
	}

	/** The thaw mapping (§13.2): what the peers are told. */
	function thaw_of(sel: Exclude<Started, 'deploy'>, core: EvictSel): string[] | 'all' | null {
		if (sel === 'inbound') return null;
		if (sel === 'all') return 'all';
		if ('path' in sel && sel.path !== undefined) return [`p:${store_key(sel.path)}`];
		if ('source' in sel && sel.source !== undefined) return 'tags' in core ? [...core.tags] : null;
		if ('varies' in sel && sel.varies !== undefined) return sel.varies.map(vary_tag);
		if ('tags' in sel && sel.tags !== undefined) return [...sel.tags];
		if ('resource' in core) return [`p:${path_of_id(core.resource.id)}`];
		if ('varies' in core) return core.varies.map(vary_tag);
		if ('tags' in core) return core.inbound ? null : [...core.tags];
		return 'all';
	}

	/** The core selectors an evict is. */
	function core_sels(sel: Evict): EvictSel[] {
		if (sel === 'all') return [{ tags: [app_tag(name)] }];
		if ('path' in sel && sel.path !== undefined) {
			const p = store_key(sel.path);
			return [{ tags: [sel.host !== undefined ? resource_tag(sel.host, p) : `p:${p}`] }];
		}
		if ('prefix' in sel && sel.prefix !== undefined) {
			const p = normalize_prefix(sel.prefix);
			if (prefix_depth(p) <= 3) return [{ tags: [prefix_tag(p)] }];
			return [{ tags: [`p:${store_key(p)}`] }, { prefix: `${store_key(p)}/` }];
		}
		if ('host' in sel && sel.host !== undefined) return [{ tags: [host_tag(sel.host)] }];
		if ('source' in sel && sel.source !== undefined) {
			const tag = sourceTag(sel.source as never, sel.args as unknown[]);
			return tag === null ? [] : [{ tags: [tag] }];
		}
		if ('tags' in sel && sel.tags !== undefined) return [{ tags: sel.tags }];
		if ('varies' in sel && sel.varies !== undefined) return [{ varies: sel.varies }];
		if ('build' in sel && sel.build !== undefined) return [{ tags: [build_tag(sel.build)] }];
		return [];
	}

	async function evict(sel: Evict, o?: EvictOptions): Promise<Evicted> {
		const s = need_store();
		const failed: {
			where: 'origin' | 'region' | 'edge' | 'nodes' | 'peers';
			name: string;
			error: unknown;
		}[] = [];
		let resources = 0;
		const sels = core_sels(sel);
		const region_sent: Promise<boolean>[] = [];
		for (const core of sels) {
			mine.set(core, sel);
			if (o?.wait === 'regions') region_heard.set(core, (p) => region_sent.push(p));
			try {
				resources += (await s.evict(core)).length;
			} catch (error) {
				warn('postrender_evict_failed', { what: JSON.stringify(sel) }, error);
				failed.push({ where: 'origin', name: backend.name, error });
			}
		}
		if (o?.wait === 'regions') {
			const n = (options.regions ?? []).length;
			const sent = await Promise.all(region_sent);
			sent.forEach((took, i) => {
				const r = options.regions![i % n]!;
				if (!took) failed.push({ where: 'region', name: r.name, error: new Error('given up') });
			});
		}
		// (the stores beside this one: a source or a tag reaches the region render cache too, §13.3)
		if (app !== null && sel !== 'all' && ('source' in sel || 'tags' in sel)) {
			const tags = core_sels(sel).flatMap((c) => ('tags' in c ? c.tags : []));
			if (tags.length > 0)
				await app.stores.evict({ tags }).catch((error: unknown) => {
					warn('postrender_evict_failed', { what: `the other stores: ${tags.join(', ')}` }, error);
					failed.push({ where: 'origin', name: 'stores', error });
				});
		}
		return { resources, failed };
	}

	// ── the request's own work ──────────────────────────────────────────────────────────────

	function count(s: RequestState, route: string): void {
		if (s.outcome === null) return;
		let c = counts.get(route);
		if (c === undefined) {
			c = {
				outcomes: Object.fromEntries(OUTCOMES.map((x) => [x, 0])) as Record<Outcome, number>,
				refused: {}
			};
			counts.set(route, c);
		}
		c.outcomes[s.outcome]++;
		if (s.outcome === 'refused' && s.code !== null)
			c.refused[s.code as RefusalCode] = (c.refused[s.code as RefusalCode] ?? 0) + 1;
	}

	function refuse(ctx: Ctx, code: RefusalCode, vary?: string): void {
		const s = ctx.state;
		s.outcome = 'refused';
		s.code = code;
		s.vary = vary;
		ctx.facts.grant = 'refused';
		const route = ctx.event.route?.id ?? ctx.path;
		if (dev)
			said.once(`${route}\0${code}`, () =>
				warn(`postrender_refused_${code}` as 'postrender_refused_cut', { route })
			);
	}

	function form_of(ctx: Ctx): Form {
		if (ctx.event.isRemoteRequest) return 'remote';
		if (ctx.event.isDataRequest) return 'data';
		if (ctx.facts.answerForm) return 'answer';
		return 'document';
	}

	function route_of(ctx: Ctx, form: Form): RoutePolicy {
		if (form === 'remote') {
			const id = /\/_app\/remote\/([^/?]+\/[^/?]+)/.exec(ctx.event.url.pathname)?.[1];
			const policy = options.remote?.find((p) => p.fn.__?.id === id);
			if (policy === undefined) return ROUTE_OFF;
			return {
				route: policy.keep === 'with-credentials' ? 'with-credentials' : 'on',
				fresh: policy.fresh,
				forms: ['document']
			};
		}
		const value = ctx.routeConfig('postrender');
		const problem = route_problem(value);
		if (problem === null) return route_policy(value, routes);
		const route = ctx.event.route?.id ?? ctx.path;
		if (dev) throw new OgygiaError('postrender_route_config_invalid', { route, why: problem });
		said.once(`config\0${route}`, () =>
			warn('postrender_route_config_invalid', { route, why: problem })
		);
		return ROUTE_OFF;
	}

	/** The resource a request names: its path and listed query, and its form. */
	function resource_of(ctx: Ctx, form: Form, listed: [string, string][]): Resource {
		const url = ctx.event.url;
		const host = url.host;
		const id = resourceKey(url.pathname, new URLSearchParams(listed));
		if (form === 'remote') return { kind: 'remote', id, host };
		if (form === 'data') {
			const inv = new URL(ctx.event.request.url).searchParams.get('x-sveltekit-invalidated') ?? '';
			return { kind: 'page', id: `${id}#data:${inv}`, host };
		}
		if (form === 'answer') return { kind: 'page', id: `${id}#answer`, host };
		return { kind: 'page', id, host };
	}

	/** The index tags a leaf files (§12.1): the edge tags are drawn from them. */
	function index_tags(ctx: Ctx, resource: Resource): string[] {
		const path = path_of_id(resource.id);
		return [
			resource_tag(resource.host, path),
			BUILD_TAG,
			app_tag(name),
			host_tag(resource.host),
			...prefix_tags(path),
			`p:${path}`,
			...(ctx.facts.sources ?? [])
		];
	}

	/** The grant of a leaf (§12.2), what remains of it from its read; null when no edge may have
	 *  it yet. */
	function grant_of(
		ctx: Ctx,
		e: PageEntry,
		walk: Walk,
		esi: boolean
	): {
		headers: Record<string, string>;
		cut: string[];
		refused: RefusalCode | null;
		tags: string[];
	} {
		const tags = [...e.tags.map(edge_tag), ...walk.map(([n]) => vary_tag(n))];
		const fit = fit_tags(tags, budget);
		if (fit.plan.grant === 'refused')
			return { headers: {}, cut: [], refused: 'tags_over_budget', tags: [] };
		const headers: Record<string, string> = {};
		const now = clock.wall();
		for (const target of edges) {
			const ok = checked.get(target.name);
			if (ok == null || !ok.ok)
				return { headers: {}, cut: [], refused: 'edge_unchecked', tags: [] };
			const life = grant_life(
				target.caps.freshness,
				target.caps.stale.swr,
				fit.plan.grant === 'cut' ? { ...e.fresh, ttl: Math.min(e.fresh.ttl, cut_ttl) } : e.fresh,
				e.read,
				e.until,
				now
			);
			const resource = ctx.state.resource!;
			Object.assign(
				headers,
				target.grant({
					...life,
					resource,
					until: e.until,
					tags: fit.kept,
					node: false,
					esi
				} as never)
			);
		}
		return { headers, cut: fit.cut, refused: null, tags: fit.kept };
	}

	/** Sets `facts.grant` for a leaf this request answers with (§12.2). */
	function grant(ctx: Ctx, e: PageEntry, walk: Walk, esi: boolean): void {
		const g = grant_of(ctx, e, walk, esi);
		if (g.refused !== null) {
			ctx.state.code = g.refused;
			ctx.facts.grant = 'refused';
			return;
		}
		const now = clock.wall();
		const marked = edges.length > 0 && edges.every((t) => t.caps.stale.swr === 'marked');
		const life = remaining(marked ? e.fresh : { ...e.fresh, swr: 0 }, e.read, e.until, now);
		const s_maxage = g.cut.length > 0 ? Math.min(life.ttl, cut_ttl) : life.ttl;
		ctx.facts.grant = {
			sMaxage: s_maxage,
			swr: life.swr,
			sie: edges.every((t) => t.caps.stale.sie) ? life.sie : 0,
			until: e.until,
			read: e.read,
			headers: g.headers,
			tags: g.tags,
			...(g.cut.length > 0 ? { tagsCut: g.cut } : {}),
			...(edges.length > 0 && edges.every((t) => t.caps.freshness === 'targeted')
				? { targeted: true }
				: {})
		};
		ctx.state.grant = {
			sMaxage: s_maxage,
			swr: life.swr,
			sie: life.sie,
			tags: g.tags.length,
			cut: g.cut.length
		};
	}

	function mark(ctx: Ctx, response: Response): Response {
		const s = ctx.state;
		if (!show_header || s.outcome === null) return response;
		const token =
			s.code === null ? s.outcome : `${s.outcome}:${s.code}${s.vary ? `; vary="${s.vary}"` : ''}`;
		try {
			response.headers.set(TRACE_HEADER, token);
			return response;
			// oxlint-disable-next-line ogygia/no-silent-failures -- immutable headers: the answer is rebuilt with the header
		} catch {
			const out = new Response(response.body, response);
			out.headers.set(TRACE_HEADER, token);
			return out;
		}
	}

	/** A leaf as the answer, stitched for this visitor when it has `serve` holes. */
	async function answer_with(
		ctx: Ctx,
		e: PageEntry,
		outcome: Outcome,
		walk: Walk
	): Promise<Response> {
		const s = ctx.state;
		s.outcome = outcome;
		const modes = stitch_modes(e.body);
		if (modes.serve) {
			ctx.facts.grant = 'refused';
			const html = await stitch_html(e.body, (endpoint) => ctx.renderHole(endpoint));
			const res = new Response(ctx.event.request.method === 'HEAD' ? null : html, {
				status: e.status,
				headers: e.headers
			});
			return mark(ctx, res);
		}
		grant(ctx, e, walk, modes.edge);
		return mark(ctx, entry_response(e, ctx.event.request));
	}

	/** One refresh of a stale leaf (§6.3): a lease, one per leaf across processes on a shared
	 *  atomic backend (per process otherwise), a place in the refresh queue, and a warm-purpose
	 *  render through the app. A full queue serves stale and does not wait. */
	function refresh(resource: Resource, walk: Walk): void {
		// (a walk's values are rebuilt from their owners' inputs, which a plugin cannot reach yet:
		// such a leaf is served stale until `ttl + swr`, then the next miss renders, §6.3)
		if (walk.length > 0 || fetch_via === null || refreshing_keys === null) return;
		const key = `${resource.kind}\0${resource.host}\0${resource.id}`;
		if (refreshing_keys.peek(key)?.kind === 'flying') return;
		a_keep(refreshing_keys.get(key));
	}

	async function run_refresh(key: string, signal: AbortSignal): Promise<void> {
		const [, host, id] = key.split('\0') as [string, string, string];
		const lease_key = `\0og:lease:${fnv1a64(key).toString(36)}`;
		const shared = backend.caps.shared && backend.caps.atomicCompare;
		const lease = `${token}.${clock.mono()}`;
		if (shared) {
			const took = await backend.meta
				.put(lease_key, lease, { ttl: REFRESH_LEASE_SEC, ifAbsent: true })
				.catch((e: unknown) => {
					said.once('lease', () =>
						warn('postrender_store_failed', { backend: backend.name, op: 'refresh lease' }, e)
					);
					return false;
				});
			if (!took) return;
		}
		try {
			await new Promise<void>((done) => {
				refreshes!.push(async () => {
					try {
						if (signal.aborted || fetch_via === null) return;
						const proto = 'https:';
						const res = await fetch_via(`${proto}//${host}${id}`, {
							credentials: 'omit',
							headers: { 'x-ogygia-purpose': 'warm', [REFRESH_HEADER]: token },
							signal
						});
						await res.body?.cancel();
					} finally {
						done();
					}
				});
			});
		} finally {
			if (shared)
				await backend.meta.delete(lease_key, lease).catch((e: unknown) => {
					// (a lease not given back ends by its own ttl, REFRESH_LEASE_SEC)
					said.once('lease', () =>
						warn('postrender_store_failed', { backend: backend.name, op: 'refresh lease' }, e)
					);
					return false;
				});
		}
	}

	async function clear(ctx: Ctx): Promise<void> {
		const url = ctx.event.url;
		const path = store_key(url.pathname);
		await evict({ path, host: url.host });
		if (edges.length > 0) cleared.set(ctx.event.request, resource_tag(url.host, path).slice(5));
	}

	/** The page store's own owner: `og-fresh`, read-your-writes at the edge (§13.5). */
	const fresh_owner: VaryOwner = {
		prefix: FRESH_OWNER_PREFIX,
		cookies: [FRESH_COOKIE],
		persist(request): readonly PersistLine[] {
			const h = cleared.get(request);
			if (h === undefined) return [];
			const prev = (cookie_of(request, FRESH_COOKIE) ?? '').split('.').filter(Boolean);
			const max_ms = Math.max(
				0,
				...edges.map((e) => e.caps.purge.latencyMs + settled_ms(e, backend))
			);
			return [
				{
					name: FRESH_COOKIE,
					value: [...prev.filter((p) => p !== h), h].slice(-FRESH_COOKIE_MAX).join('.'),
					maxAge: Math.ceil(max_ms / 1000) + FRESH_COOKIE_SLACK_SEC,
					httpOnly: true,
					sameSite: 'lax',
					why: 'read_your_writes'
				}
			];
		}
	};

	function trace(ctx: Ctx): void {
		const s = ctx.state;
		const route = ctx.event.route?.id ?? ctx.path;
		count(s, route);
		if (options.observe === undefined || s.outcome === null || s.resource === null) return;
		const t: PostrenderTrace = {
			route,
			resource: s.resource,
			outcome: s.outcome,
			code: s.code,
			...(s.vary !== undefined ? { vary: s.vary } : {}),
			walk: s.walk.map(([n]) => [n, null] as const),
			edge:
				edges.length === 0
					? null
					: {
							key: edge_key_of(s.proof, ctx.facts.edge !== null),
							...(s.proof !== null ? { proof: s.proof } : {})
						},
			grant: s.grant,
			persisted: ctx.facts.persisted.map((p) => p.why),
			ms: { lookup: s.ms.lookup, render: s.ms.render, write: s.ms.write }
		};
		try {
			options.observe(t);
			said.ok('observe');
		} catch (e) {
			said.once('observe', () => warn('postrender_observe_failed', {}, e));
		}
	}

	// ── the plugin ──────────────────────────────────────────────────────────────────────────

	const plugin: Postrender = {
		name: '@ogygia/postrender',
		owners: [fresh_owner],
		setup(a) {
			life.close();
			(store as { scope?: Scope } | null)?.scope?.close();
			life = scope();
			app = a;
			store = a.stores.open<PageEntry>({
				name: STORE_NAME,
				backend: view,
				ttl: store_ttl,
				evicted: async (sel, resources) => {
					const by = mine.get(sel) ?? ('tags' in sel && sel.inbound ? 'inbound' : null);
					await fan_out(by ?? (sel as never), sel, resources);
				}
			});
			purges = purger({ edges, backend, owner: life, waitUntil: (w) => a.keepAlive(w) });
			const region_backends = options.regions ?? [];
			regions =
				region_backends.length === 0
					? null
					: outbox({
							name: 'postrender regions',
							send: async (item) => {
								await region_backends[item.region]!.evict(item.sel);
							},
							retry: REGION_POLICY,
							giveUp: (item, error) =>
								warn(
									'postrender_evict_failed',
									{ what: `region ${region_backends[item.region]!.name}` },
									error
								),
							waitUntil: (w) => a.keepAlive(w)
						});
			refreshes = queue<() => Promise<void>>({
				name: 'postrender refresh',
				max: options.refreshConcurrency ?? BACKGROUND_RENDERS,
				owner: life,
				start: (job, place) => {
					// (a refresh's own failure is its render's: core says what failed there)
					// oxlint-disable-next-line ogygia/no-silent-failures -- the place is given back whatever the render did
					void job().finally(() => place.release());
				}
			});
			refreshing_keys = flights<string, void>({
				name: 'postrender refresh lease',
				keep: 0,
				run: (key, signal) => run_refresh(key, signal)
			});
			if (options.bus !== undefined) {
				const local = (
					backend as { [LOCAL_EVICT]?: (ids: readonly string[] | '*') => Promise<void> }
				)[LOCAL_EVICT];
				options.bus.subscribe((message) => {
					if (local === undefined) return;
					const ids = message === '*' ? '*' : (JSON.parse(message) as string[]);
					void local(ids).catch((e) =>
						said.once('bus-evict', () =>
							warn('postrender_store_failed', { backend: backend.name, op: 'evict' }, e)
						)
					);
				}, life);
			}
			for (const target of edges) {
				if (target.check === undefined || proof === undefined) continue;
				const run = () => {
					target.check!(proof).then(
						(c) => checked.set(target.name, c),
						(error: unknown) =>
							checked.set(target.name, { ok: false, code: 'check_failed', detail: String(error) })
					);
				};
				run();
				life.every(run, CHECK_INTERVAL_MS);
			}
		},
		state: new_state,
		request(ctx: Ctx) {
			const request = ctx.event.request;
			if (edges.length === 0 || proof === undefined) return;
			const key = request.headers.get('og-key');
			if (key === null && !request.headers.has('og-rid')) return;
			const proven = proof.prove(request, ctx.event.platform);
			ctx.state.proof = proven;
			ctx.facts.edgeProof = proven.ok;
			if (!proven.ok) {
				if (key !== null && clock.mono() - last_unproven >= UNPROVEN_SAY_INTERVAL_MS) {
					last_unproven = clock.mono();
					warn('postrender_edge_unproven', {});
				}
				return;
			}
			if (key === null || key === NO_CACHE) return;
			const k = parseKey(key);
			if (k === null || k === 'bypass' || 'hashed' in k) return;
			if (k.kind === 'n') {
				// a node read: origin answers what it knows of the node, or nothing (never cached)
				ctx.state.outcome = 'node';
				return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
			}
			ctx.facts.edge = {
				varies: new Map(k.walk),
				sources: new Map(k.walk.map(([n], i) => [n, k.hashes[i]!])),
				resource: k.resource
			};
		},
		async page(ctx: Ctx) {
			const s = ctx.state;
			const { event, facts } = ctx;
			const a = app!;
			const request = event.request;
			s.ms.at = clock.mono();
			fetch_via = event.fetch;
			if (request.headers.get(REFRESH_HEADER) === token) own_refresh.add(facts);
			const form = form_of(ctx);
			s.form = form;
			s.path = event.url.pathname;
			const policy = route_of(ctx, form);
			s.policy = policy;
			s.fresh = resolve_fresh(options.fresh, policy.fresh).fresh;
			const { listed, unlisted } = a.listedQuery(event.url);
			const other = unlisted.filter((n) => !(form === 'data' && n === 'x-sveltekit-invalidated'));
			const bypass = request.headers.get('og-key') === NO_CACHE && facts.edgeProof;
			const input: RequestInput = {
				method: method_of(request.method),
				kind: form === 'document' ? 'page' : form,
				query: query_of(other.length, listed.length),
				private: facts.private,
				building: a.building(),
				route: policy.route,
				form: form === 'remote' || policy.forms.includes(form),
				credentials: a.credentialed(request),
				bypass,
				dev: dev && !a.building()
			};
			const plan = REQUEST.decide(input);
			s.plan = plan;
			facts.storable = plan.storable;
			if (plan.store && facts.sources === null) facts.sources = [];
			// (the deploy check runs once per build per process; the page never waits for it)
			if (!dev && !a.building())
				a.keepAlive(
					deploys
						.check(version)
						.catch((e) =>
							said.once('deploy', () =>
								warn('postrender_store_failed', { backend: backend.name, op: 'deploy check' }, e)
							)
						)
				);
			if (!plan.serve) {
				if (plan.personal) facts.grant = 'refused';
				s.outcome = plan.teach !== null ? null : 'bypass';
				s.code = bypass ? 'bypass_cookie' : null;
				return;
			}
			// (what the render reads of its visitor is noted from now on: a cookie, a header, `locals`)
			if (plan.store) a.observeReads(event);
			const resource = resource_of(ctx, form, listed);
			s.resource = resource;
			s.read = clock.wall();
			const got = await need_store().get(resource, request, request.signal);
			s.ms.lookup = clock.mono() - s.ms.at;
			if (got === STALE) {
				// the visitor left while it waited (#151): nothing further, nothing stored, nothing said
				s.left = true;
				s.outcome = null;
				return;
			}
			s.walk = got.walk;
			if ('hit' in got) {
				const e = got.hit;
				const age: Age = age_of(e.fresh, e.read, e.until, clock.wall());
				const plan_f = FRESH.decide({
					age,
					render: 'none',
					refreshing: false,
					queue:
						(refreshes?.holding ?? 0) >= (options.refreshConcurrency ?? BACKGROUND_RENDERS)
							? 'full'
							: 'room'
				});
				if (plan_f.refresh && !own_refresh.has(facts)) refresh(resource, got.walk);
				return answer_with(ctx, e, age === 'swr' ? 'stale-swr' : 'hit', got.walk);
			}
			s.ticket = 'open' in got ? got.open : got.alone;
		},
		async response(ctx: Ctx, response: Response) {
			const s = ctx.state;
			const { facts, event } = ctx;
			const plan = s.plan;
			if (plan === null) return;
			if (plan.clears && response.status < 400) await clear(ctx);
			if (plan.teach !== null) {
				const why =
					plan.teach === 'credentials'
						? ({ code: 'credentials' } as const)
						: refused_before_body({
								status: response.status,
								headers: response.headers,
								form: s.form,
								app: facts.appCacheControl,
								per_visitor: facts.reads.perVisitor,
								cut: facts.cut,
								streamed: facts.streamed
							});
				s.outcome = why === null ? 'stored' : 'refused';
				s.code = why?.code ?? null;
				s.vary = why !== null && 'vary' in why ? why.vary : undefined;
				return mark(ctx, response);
			}
			if (s.left) return;
			if (!plan.serve || s.resource === null) return mark(ctx, response);
			const ticket = s.ticket;
			const stale = stale_of.get(facts);
			const settle_none = () => {
				if (ticket !== null) a_keep(ticket.settle(null, facts.reads, []));
			};
			s.ms.render = clock.mono() - s.ms.at - s.ms.lookup;
			// 404 and 410 are answers: every leaf of the resource goes, so no outage brings it back
			if (response.status === 404 || response.status === 410) {
				settle_none();
				refuse(ctx, 'status');
				await need_store()
					.evict({ resource: s.resource })
					.catch((e) => warn('postrender_evict_failed', { what: s.resource!.id }, e));
				return mark(ctx, response);
			}
			// a failed render inside the stale-if-error window: the stale leaf answers
			if ((response.status >= 500 || facts.cut !== null) && stale !== undefined) {
				const e = stale.value;
				if (age_of(e.fresh, e.read, Math.min(e.until, stale.expires), clock.wall()) !== 'dead') {
					settle_none();
					await response.body?.cancel();
					return answer_with(ctx, e, 'stale-sie', stale.varies);
				}
			}
			if (!plan.store) {
				settle_none();
				refuse(ctx, 'credentials');
				return mark(ctx, response);
			}
			const before = refused_before_body({
				status: response.status,
				headers: response.headers,
				form: s.form,
				app: facts.appCacheControl,
				per_visitor: facts.reads.perVisitor,
				cut: facts.cut,
				streamed: facts.streamed
			});
			if (before !== null) {
				settle_none();
				refuse(ctx, before.code, before.vary);
				return mark(ctx, response);
			}
			const redirect = permanent_redirect(response.status, response.headers);
			const html = redirect ? '' : await response.text();
			const after = redirect ? null : refused_after_body(html, s.form, backend.caps.maxValueBytes);
			const rebuilt = () =>
				new Response(redirect ? null : html, {
					status: response.status,
					statusText: response.statusText,
					headers: response.headers
				});
			if (after !== null) {
				settle_none();
				refuse(ctx, after);
				return mark(ctx, rebuilt());
			}
			const modes = redirect ? { serve: false, edge: false } : stitch_modes(html);
			const shell = !modes.serve && modes.edge ? esi_rewrite(html, s.path) : html;
			const body = s.form === 'document' || s.form === 'answer' ? stored_body(shell) : shell;
			const headers = shared_headers(response.headers);
			if (modes.edge && !modes.serve) headers['surrogate-control'] = 'content="ESI/1.0"';
			const tags = index_tags(ctx, s.resource);
			const t_write = clock.mono();
			const entry = await page_entry({
				resource: `${s.resource.host}\0${s.resource.kind}\0${s.resource.id}`,
				status: redirect ? (response.status as 301 | 308) : 200,
				headers,
				body,
				read: s.read,
				fresh: s.fresh,
				until: Infinity,
				tags
			});
			if (ticket !== null) {
				const resource = s.resource;
				a_keep(
					ticket.settle(entry, facts.reads, tags).then(() => {
						note_written(resource);
					})
				);
				s.outcome = 'stored';
			} else s.outcome = 'not-stored';
			s.ms.write = clock.mono() - t_write;
			if (modes.serve) {
				facts.grant = 'refused';
				const stitched = await stitch_html(body, (endpoint) => ctx.renderHole(endpoint));
				return mark(ctx, new Response(stitched, { status: 200, headers: response.headers }));
			}
			grant(ctx, entry, s.walk.length > 0 ? s.walk : walk_of(facts), modes.edge);
			const out = entry_response(entry, event.request);
			// (the answer's own headers that a stored copy does not replay, a Vary among them)
			response.headers.forEach((v, k) => {
				if (!out.headers.has(k) && k !== 'content-length') out.headers.set(k, v);
			});
			return mark(ctx, out);
		},
		done(ctx: Ctx) {
			trace(ctx);
		},
		async invalidate(tags: string[]) {
			const s = need_store();
			const sel = { tags, inbound: true as const };
			mine.set(sel, 'inbound');
			await s.evict(sel);
		},
		lastBuild(build: string) {
			return deploys.check(build);
		},
		evict,
		async warm(plan: WarmPlan): Promise<Warmed> {
			const skipped: { path: string; why: string }[] = [];
			let paths: { path: string; host: string | undefined }[];
			if (plan.from === 'previous-build') {
				const before = await deploys.check(version);
				const leaves = before === undefined ? [] : await deploys.snapshot(before);
				paths = leaves
					.filter((l) => l.kind === 'page' && !l.id.includes('#'))
					.map((l) => ({ path: l.id, host: l.host }));
			} else paths = plan.from.map((p) => ({ path: p, host: plan.host }));
			const via = fetch_via;
			if (via === null) {
				for (const p of paths)
					skipped.push({ path: p.path, why: 'no request has reached this process yet' });
				return { rendered: 0, skipped };
			}
			let rendered = 0;
			let left = paths.length;
			const all_done = Promise.withResolvers<void>();
			if (left === 0) all_done.resolve();
			const q = queue<{ path: string; host: string | undefined }>({
				name: 'postrender warm',
				max: plan.concurrency ?? options.refreshConcurrency ?? BACKGROUND_RENDERS,
				owner: life,
				start: (job, place) => {
					const host = job.host ?? plan.host;
					const url = host === undefined ? job.path : `https://${host}${job.path}`;
					// oxlint-disable-next-line ogygia/no-silent-failures -- each job's failure is pushed to `skipped`, which warm() returns to its caller
					void via(url, {
						credentials: 'omit',
						headers: { 'x-ogygia-purpose': 'warm' },
						...(plan.signal ? { signal: plan.signal } : {})
					})
						.then(async (res) => {
							await res.body?.cancel();
							if (res.ok) rendered++;
							else skipped.push({ path: job.path, why: `status ${res.status}` });
						})
						.catch((e: unknown) => skipped.push({ path: job.path, why: String(e) }))
						.finally(() => {
							place.release();
							if (--left === 0) all_done.resolve();
						});
				}
			});
			for (const p of paths) q.push(p);
			await all_done.promise;
			return { rendered, skipped };
		},
		async explain(request: Request): Promise<Explained> {
			const url = new URL(request.url);
			const a = app!;
			const { listed } = a.listedQuery(url);
			const resource: Resource = {
				kind: 'page',
				id: resourceKey(url.pathname, new URLSearchParams(listed)),
				host: url.host
			};
			const walked = await a.unobserved(() => need_store().walk(resource, request));
			const walk = (walked?.names ?? []).map((n) => [n, null] as const);
			const unknown = (walked?.names ?? []).filter((n) => walked!.get(n) === undefined);
			return {
				resource,
				walk,
				endsAt: walked === null ? 'unknown' : 'node',
				fresh: null,
				age: null,
				etag: null,
				edge: null,
				unknown
			};
		},
		stats(): PostrenderStats {
			const moved = (store as { moved?: number } | null)?.moved ?? 0;
			const purge_stats = purges?.stats() ?? {};
			return {
				routes: Object.fromEntries(counts),
				store: { entries: 0, bytes: 0, moved },
				purges: Object.fromEntries(
					Object.entries(purge_stats).map(([k, v]) => [
						k,
						{ queued: v.queued, sent: v.sent, failed: v.failed }
					])
				),
				published: {},
				views: {}
			};
		},
		async probe(o: ProbeOptions): Promise<ProbeReport> {
			const checks: ProbeReport['checks'][number][] = [];
			for (const target of edges) {
				const c = checked.get(target.name);
				checks.push({
					target: target.name,
					check: 'config',
					ok: c == null ? false : c.ok,
					...(c != null && !c.ok ? { detail: `${c.code}: ${c.detail}` } : {})
				});
				const f = o.fetch ?? fetch;
				const [a, b] = await Promise.all(
					o.variants.map((v) => f(o.url, { ...v, ...(o.signal ? { signal: o.signal } : {}) }))
				);
				const ka = a!.headers.get('og-key-granted');
				const kb = b!.headers.get('og-key-granted');
				checks.push({
					target: target.name,
					check: 'keys-on-og-key',
					ok: ka !== null && kb !== null && ka !== kb,
					detail: `${ka ?? 'none'} / ${kb ?? 'none'}`
				});
				if (o.origin === undefined)
					checks.push({
						target: target.name,
						check: 'edge-proof',
						ok: 'skipped',
						detail: 'no origin given'
					});
				else {
					const forged = await f(new URL(new URL(o.url).pathname, o.origin), {
						headers: { 'og-key': 'l./' }
					});
					checks.push({
						target: target.name,
						check: 'edge-proof',
						ok: !forged.headers.has('og-key-granted')
					});
				}
			}
			return { ok: checks.every((c) => c.ok !== false), checks };
		},
		async views(batch: LogBatch): Promise<ViewsIngested> {
			const target = edges.find((e) => e.name === batch.target);
			const dropped: Partial<Record<ViewDrop, number>> = {};
			const hits = [];
			for (const line of batch.lines) {
				const parsed = target?.caps.log?.parse(line) ?? {
					ok: false as const,
					drop: 'unparsed' as const
				};
				if (parsed.ok) hits.push(parsed.hit);
				else dropped[parsed.drop] = (dropped[parsed.drop] ?? 0) + 1;
			}
			const ingest = (app as { views?: { ingest(r: readonly unknown[]): Promise<number> } } | null)
				?.views;
			let exposed = 0;
			if (ingest !== undefined && hits.length > 0) {
				try {
					exposed = await ingest.ingest(hits);
				} catch (error) {
					dropped.core = (dropped.core ?? 0) + hits.length;
					said.once('views', () =>
						warn('postrender_store_failed', { backend: 'views', op: 'ingest' }, error)
					);
				}
			}
			return { lines: batch.lines.length, records: hits.length, exposed, dropped, lost: 0 };
		}
	};

	(plugin as Postrender & { [INTERNALS]: Internals })[INTERNALS] = {
		purger: () => purges,
		close() {
			life.close();
			(store as { scope?: Scope } | null)?.scope?.close();
			store = null;
		}
	};

	function a_keep(work: Promise<unknown>): void {
		if (app !== null) app.keepAlive(work);
	}

	return plugin;
}

/** The keyed varies a render read, in first-read order: its walk when it opened none. */
function walk_of(facts: RequestFacts): Walk {
	const out: (readonly [string, string])[] = [];
	for (const [n, v] of facts.reads.varies ?? []) if (v !== null) out.push([n, v]);
	return out;
}

function query_of(other: number, listed: number): RequestInput['query'] {
	if (other > 0) return 'other';
	return listed > 0 ? 'listed' : 'none';
}

function edge_key_of(proof: EdgeProven | null, keyed: boolean): 'covers' | 'absent' | 'unproven' {
	if (proof === null) return 'absent';
	if (!proof.ok) return 'unproven';
	return keyed ? 'covers' : 'absent';
}

function cookie_of(request: Request, name: string): string | undefined {
	const header = request.headers.get('cookie');
	if (header === null) return undefined;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
	}
	return undefined;
}

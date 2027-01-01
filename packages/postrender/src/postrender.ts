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
 *
 * @packageDocumentation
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
	DevtoolsEventInput,
	EvictSel,
	Grant,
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
	UNPROVEN_SAY_INTERVAL_MS,
	EDGE_CERT_WARN_DAYS,
	DEVTOOLS_TREE_MAX
} from './defaults.ts';
import { deploy, written_key, type Deploy, type SnapshotLeaf } from './deploy.ts';
import { publisher, RouteNodes, type KvsStore, type NodeStep, type Publisher } from './kvs.ts';
import {
	NO_CACHE,
	boundKey,
	by_name,
	edgeKey,
	normalize_prefix,
	parseKey,
	resourceKey,
	store_key
} from './edge/key.ts';
import { nodeAnswerHeaders, node_url } from './edge/wire.ts';
import { strip_overlap } from './edge/strip.ts';
import { read_edge_headers } from './origin-edge.ts';
import { entry_response, page_entry, shared_headers, stored_body } from './entry.ts';
import {
	age_of,
	FRESH,
	grant_life,
	granted_fresh,
	remaining,
	resolve_fresh,
	type Age
} from './fresh.ts';
import { fnv1a64 } from './hash.ts';
import { memory } from './backends/memory.ts';
import { LOCAL_EVICT } from './backends/tiered.ts';
import { line, OgygiaError, warn, type RefusalCode } from './messages.ts';
import { page_backend, type Asker } from './page-backend.ts';
import { purger, type EdgeEvict, type Purger } from './purge.ts';
import { method_of, REQUEST, type RequestInput, type RequestPlan } from './request.ts';
import { permanent_redirect, refused_after_body, refused_before_body } from './refuse.ts';
import { ROUTE_OFF, route_policy, route_problem, type RoutePolicy } from './route.ts';
import { esi_rewrite, stitch_html, stitch_modes } from './stitch.ts';
import {
	app_tag,
	build8,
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
import { hand_on, LogGap, read_log_batch } from './views.ts';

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

type RefreshJob = { readonly run: () => Promise<void>; readonly gone: () => void };

type Form = 'document' | 'data' | 'answer' | 'remote' | 'hole';
type EvictStartedBy = Evict | 'inbound' | 'deploy';

/** The rigs' and tests' reach into one store (not exported from the package). */
export const INTERNALS: unique symbol = Symbol.for('ogygia.postrender.internals');
export interface Internals {
	readonly purger: () => Purger | null;
	/** Resolves once every KV edge's publisher is idle (benches wait on it). */
	readonly published: () => Promise<void>;
	/** Ends the store: its vary store, its timers and its outboxes. */
	close(): void;
}
type Outcome = PostrenderTrace['outcome'];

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
	visitor_left: boolean;
	streaming: boolean;
	leaf_for_devtools: PageEntry | null;
	outcome: Outcome | null;
	code: RefusalCode | BypassCode | null;
	vary: string | undefined;
	proof: EdgeProven | null;
	strip_conflict: readonly string[];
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
	visitor_left: false,
	streaming: false,
	leaf_for_devtools: null,
	outcome: null,
	code: null,
	vary: undefined,
	proof: null,
	strip_conflict: [],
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

const DAY_MS = 86_400_000;

type Publishing = { readonly target: string; readonly p: Publisher; readonly nodes: RouteNodes };

function kvs_store(target: EdgeTarget): KvsStore {
	const own = target as EdgeTarget & Partial<Pick<KvsStore, 'describe' | 'update'>>;
	const list = (prefix: string) => target.list!(prefix);
	if (own.describe !== undefined && own.update !== undefined)
		return { describe: own.describe, update: own.update, list };
	return {
		describe: async () => ({ etag: '', bytes: 0 }),
		update: async (ops) => {
			await target.publish!(ops);
			return 'ok';
		},
		list
	};
}
const SWEEP_AGAIN_MS = 3_600_000;
const path_of_id = (id: string): string => id.replace(/[?#].*$/, '');

// @why Kit serves a remote call at `<base>/<app_dir>/remote/<hash>/<name>`, and `<hash>/<name>` is the function's id (test: test/forms.test.ts › a remote query with a keep policy is served from the store with the same payload, and recomputed for another)
const remote_id = (pathname: string): string =>
	/\/remote\/([^/]+\/[^/]+)$/.exec(pathname)?.[1] ?? pathname;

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
	const kv_edges = edges
		.filter((t) => t.caps.nodes === 'kv')
		.map((target) => {
			const lease = (target as { lease?: Backend<unknown> }).lease ?? backend;
			if (!lease.caps.shared || !lease.caps.atomicCompare)
				throw new OgygiaError('postrender_kvs_needs_shared_lease', { target: target.name });
			return { target, lease: lease.meta };
		});
	const cut_ttl = options.cutTtl ?? CUT_TTL_SEC;
	const routes = options.routes ?? 'all';
	const settled = Math.max(0, ...edges.map((e) => settled_ms(e, backend)));
	const drain_ms = Math.max(options.deployDrainMs ?? DEFAULT_DEPLOY_DRAIN_MS, settled);
	const budget = tag_budget(edges, options.maxTags);
	const show_header = dev || options.header === true;
	const own_refresh_token = random.uuid();
	const said = say({ max: SAY_MAX });
	const BUILD_TAG = build_tag(version);

	let life: Scope = scope();
	let app: ServerApp<unknown> | null = null;
	const log_gap = new LogGap();
	const views_taken_by_target = new Map<string, ViewsStats>();
	let store: VaryStore<PageEntry> | null = null;
	let purges: Purger | null = null;
	let regions: Outbox<{ region: number; sel: Parameters<Backend['evict']>[0] }> | null = null;
	let refreshes: Queue<RefreshJob> | null = null;
	let refreshing_keys: Flights<string, void> | null = null;
	let publishing: readonly Publishing[] = [];
	let latest_event_fetch: typeof fetch | null = null;
	const check_of_target = new Map<string, EdgeCheck | null>(
		edges.map((e) => [e.name, e.check ? null : { ok: true }])
	);
	function say_cert_problems(): void {
		if (proof === undefined) return;
		const results = edges.map((e) => check_of_target.get(e.name));
		const read = results.every((c) => c != null && c.ok && c.certs !== undefined);
		if (read) {
			const presented = new Set(
				results.flatMap((c) => (c != null && c.ok ? (c.certs ?? []) : []).map((x) => x.pin))
			);
			for (const pin of proof.pins)
				if (!presented.has(pin.toLowerCase()))
					said.once(`pin\0${pin}`, () => warn('postrender_edge_pin_unused', { pin }));
		}
		const now = clock.wall();
		for (const c of results)
			for (const cert of c != null && c.ok ? (c.certs ?? []) : []) {
				const days = Math.floor((cert.notAfter - now) / DAY_MS);
				if (days < EDGE_CERT_WARN_DAYS)
					said.once(`expiring\0${cert.pin}\0${Math.floor(now / DAY_MS)}`, () =>
						warn('postrender_edge_cert_expiring', { pin: cert.pin, days })
					);
			}
	}
	const own_refresh = new WeakSet<RequestFacts>();
	const stale_kept_for_failed_render = new WeakMap<
		RequestFacts,
		VaryEntry<PageEntry> & { kind: 'leaf' }
	>();
	const cleared_page_of_write = new WeakMap<Request, string>();
	const evict_started_by = new WeakMap<EvictSel, EvictStartedBy>();
	const region_send_listener = new WeakMap<EvictSel, (sent: Promise<boolean>) => void>();
	const written_since_merge = new Map<string, SnapshotLeaf>();
	let flushed_at = 0;
	const counts = new Map<
		string,
		{ outcomes: Record<Outcome, number>; refused: Partial<Record<RefusalCode, number>> }
	>();
	let last_unproven = -Infinity;

	const deploys: Deploy = deploy({
		meta: backend.meta,
		max_value_bytes: backend.caps.maxValueBytes,
		leaves: (build) => build_leaves_still_indexed(build),
		evict: async (build) => {
			const s = need_store();
			const sel = { tags: [build_tag(build)] } as const;
			evict_started_by.set(sel, 'deploy');
			await s.evict(sel);
		},
		moving: (build, previous) => {
			for (const kv of publishing) {
				kv.p.deploy(build8(build), []);
				a_keep(kv.p.idle());
			}
			if (previous === undefined) return;
			// oxlint-disable-next-line ogygia/no-silent-failures -- `purge` resolves once queued and never rejects
			void purges?.purge({ build: previous }, { drainMs: drain_ms });
			for (const kv of publishing) {
				const sweep = () => {
					kv.p.sweep(build8(previous));
					a_keep(kv.p.idle());
				};
				life.timeout(sweep, drain_ms);
				life.timeout(sweep, drain_ms + SWEEP_AGAIN_MS);
			}
		}
	});

	async function build_leaves_still_indexed(build: string): Promise<SnapshotLeaf[]> {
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

	function note_written(resource: Resource): void {
		written_since_merge.set(`${resource.kind}\0${resource.host}\0${resource.id}`, resource);
		const now = clock.mono();
		if (now - flushed_at < WRITTEN_FLUSH_MS) return;
		flushed_at = now;
		const batch = [...written_since_merge.values()];
		written_since_merge.clear();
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

	function a_of(): ServerApp<unknown> {
		if (app === null) throw new OgygiaError('postrender_not_wired');
		return app;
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
			if (facts !== null) stale_kept_for_failed_render.set(facts, e);
		}
	});

	const store_ttl = (e: PageEntry): number => {
		const { ttl, swr, sie } = e.fresh;
		if (clock.wall() - e.read >= ttl * 1000) return ttl * 1000;
		return (ttl + swr + sie) * 1000;
	};

	async function fan_out(sel: EvictStartedBy, core: EvictSel, ids: readonly Resource[]) {
		const heard = region_send_listener.get(core);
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
		if (edge !== null && purges != null) {
			await purges.purge(edge);
			dt({ op: 'purged', what: edges.map((e) => e.name).join(',') });
		}
		const thaw = peer_thaw_of(sel, core);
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
		sel: Exclude<EvictStartedBy, 'deploy'>,
		core: EvictSel,
		ids: readonly Resource[]
	): EdgeEvict | null {
		if (edges.length === 0) return null;
		const hosts = (fallback: string | undefined) =>
			fallback !== undefined ? [fallback] : [...new Set(ids.map((r) => r.host))];
		if (sel === 'all') return { all: name };
		// @why an evict the backend did not confirm names no resource, so a path or prefix purge knows no host or page to reach: it purges by the evict's tags instead, which every copy of those pages carries at the edge (test: test/comments-b-postrender.test.ts › an evict whose backend call fails still purges the edge and tells the bus, since the store may have dropped the pages before the answer was lost (#2985))
		const named =
			sel !== 'inbound' && (ids.length > 0 || ('host' in sel && sel.host !== undefined));
		if (sel !== 'inbound') {
			if ('path' in sel && sel.path !== undefined && named)
				return { path: store_key(sel.path), hosts: hosts(sel.host) };
			if ('prefix' in sel && sel.prefix !== undefined && named)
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

	function peer_thaw_of(
		sel: Exclude<EvictStartedBy, 'deploy'>,
		core: EvictSel
	): string[] | 'all' | null {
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
			evict_started_by.set(core, sel);
			if (o?.wait === 'regions') region_send_listener.set(core, (p) => region_sent.push(p));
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
		if (app !== null && sel !== 'all' && ('source' in sel || 'tags' in sel)) {
			const tags = core_sels(sel).flatMap((c) => ('tags' in c ? c.tags : []));
			if (tags.length > 0)
				await app.stores.evict({ tags }).catch((error: unknown) => {
					warn('postrender_evict_failed', { what: `the other stores: ${tags.join(', ')}` }, error);
					failed.push({ where: 'origin', name: 'stores', error });
				});
		}
		dt({ op: 'evicted', what: JSON.stringify(sel), count: resources });
		return { resources, failed };
	}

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
		if (ctx.forPage) return 'hole';
		if (ctx.event.isDataRequest) return 'data';
		if (ctx.facts.answerForm) return 'answer';
		return 'document';
	}

	function route_of(ctx: Ctx, form: Form): RoutePolicy {
		if (form === 'remote') {
			const id = remote_id(ctx.event.url.pathname);
			// @why Kit sets a remote function's id when it initializes it, so one with no id yet names nothing (test: test/forms.test.ts › a remote policy whose function has no id yet is said once, and keeps nothing)
			for (const p of options.remote ?? [])
				if (p.fn.__?.id === undefined)
					said.once(`remote\0${p.fn.name}`, () =>
						warn('postrender_remote_unbound', { fn: p.fn.name || 'a remote query' })
					);
			const policy = options.remote?.find((p) => p.fn.__?.id === id);
			if (policy === undefined) return ROUTE_OFF;
			return {
				route: policy.keep === 'with-credentials' ? 'with-credentials' : 'on',
				fresh: policy.fresh,
				forms: ['document']
			};
		}
		if (form === 'hole') return route_policy(undefined, routes);
		const value = ctx.routeConfig('postrender');
		const problem = route_problem(value);
		if (problem === null) return route_policy(value, routes);
		const route = ctx.event.route?.id ?? ctx.path;
		if (dev) throw new OgygiaError('postrender_route_config_invalid', { route, why: problem });
		said.once(`config\0${route}`, () =>
			console.warn(line('postrender_route_config_invalid', { route, why: problem }))
		);
		return ROUTE_OFF;
	}

	function resource_of(ctx: Ctx, form: Form, listed: [string, string][]): Resource {
		const url = ctx.event.url;
		const host = url.host;
		const id = resourceKey(url.pathname, new URLSearchParams(listed));
		if (form === 'remote')
			return {
				kind: 'remote',
				id: `${remote_id(url.pathname)}?${url.searchParams.get('payload') ?? ''}`,
				host
			};
		if (form === 'hole') return { kind: 'hole', id: hole_id(ctx.event.url.searchParams), host };
		if (form === 'data') {
			const inv = new URL(ctx.event.request.url).searchParams.get('x-sveltekit-invalidated') ?? '';
			return { kind: 'page', id: `${id}#data:${inv}`, host };
		}
		if (form === 'answer') return { kind: 'page', id: `${id}#answer`, host };
		return { kind: 'page', id, host };
	}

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
		if (ctx.state.strip_conflict.length > 0)
			return { headers: {}, cut: [], refused: 'strip_conflict', tags: [] };
		const tags = [...e.tags.map(edge_tag), ...walk.map(([n]) => vary_tag(n))];
		const fit = fit_tags(tags, budget);
		if (fit.plan.grant === 'refused')
			return { headers: {}, cut: [], refused: 'tags_over_budget', tags: [] };
		const headers: Record<string, string> = {};
		const now = clock.wall();
		for (const target of edges) {
			const ok = check_of_target.get(target.name);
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

	async function grant(ctx: Ctx, e: PageEntry, walk: Walk, esi: boolean): Promise<void> {
		const g = grant_of(ctx, e, walk, esi);
		if (g.refused !== null) {
			ctx.state.code = g.refused;
			ctx.facts.grant = 'refused';
			return;
		}
		const key = await granted_key(ctx, walk);
		if (key !== null) g.headers['og-key-granted'] = key;
		const now = clock.wall();
		const marked = edges.length > 0 && edges.every((t) => t.caps.stale.swr === 'marked');
		const life = remaining(granted_fresh(e.fresh, marked), e.read, e.until, now);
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

	async function granted_key(ctx: Ctx, walk: Walk): Promise<string | null> {
		if (!ctx.facts.edgeProof || ctx.state.resource === null) return null;
		const hashes: string[] = [];
		for (const [n] of walk) {
			const m = a_of().edgeMember(n);
			if (m === undefined || m.hash === '') return null;
			hashes.push(m.hash);
		}
		return boundKey(edgeKey('l', ctx.state.resource.id, walk, hashes));
	}

	async function answer_with(
		ctx: Ctx,
		e: PageEntry,
		outcome: Outcome,
		walk: Walk
	): Promise<Response> {
		const s = ctx.state;
		s.outcome = outcome;
		s.leaf_for_devtools = e;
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
		await grant(ctx, e, walk, modes.edge);
		publish_nodes(ctx, walk);
		return mark(ctx, chain(ctx, entry_response(e, ctx.event.request), walk));
	}

	function leaf_of(
		ctx: Ctx,
		html: string,
		status: 200 | 301 | 308,
		response_headers: Headers
	): { entry: Promise<PageEntry>; tags: string[]; modes: { serve: boolean; edge: boolean } } {
		const s = ctx.state;
		const redirect = status !== 200;
		const modes = redirect ? { serve: false, edge: false } : stitch_modes(html);
		const shell = !modes.serve && modes.edge ? esi_rewrite(html, s.path) : html;
		const body = s.form === 'document' || s.form === 'answer' ? stored_body(shell) : shell;
		const headers = shared_headers(response_headers);
		if (modes.edge && !modes.serve) headers['surrogate-control'] = 'content="ESI/1.0"';
		const tags = index_tags(ctx, s.resource!);
		const entry = page_entry({
			resource: `${s.resource!.host}\0${s.resource!.kind}\0${s.resource!.id}`,
			status,
			headers,
			body,
			read: s.read,
			fresh: s.fresh,
			until: Math.min(
				Infinity,
				...keyed_varies_read(ctx.facts).map(([n, v]) => a_of().changesAt(n, v))
			),
			tags
		});
		return { entry, tags, modes };
	}

	function streamed(ctx: Ctx, response: Response, ticket: Ticket<PageEntry> | null): Response {
		const s = ctx.state;
		const { facts, event } = ctx;
		const settle_none = () => {
			if (ticket !== null) a_keep(ticket.settle(null, facts.reads, []));
		};
		const before = refused_before_body({
			status: response.status,
			headers: response.headers,
			form: s.form,
			app: facts.appCacheControl,
			per_visitor: facts.reads.perVisitor,
			cut: facts.cut,
			streamed: false
		});
		const why =
			before ?? (a_of().persisted(event.request).length > 0 ? { code: 'personal' as const } : null);
		const source = response.body;
		if (why !== null || source === null) {
			settle_none();
			refuse(ctx, why?.code ?? 'status', why !== null && 'vary' in why ? why.vary : undefined);
			return mark(ctx, response);
		}
		s.outcome = 'refused';
		s.code = 'streamed';
		s.streaming = true;
		const reader = source.getReader();
		const decoder = new TextDecoder();
		const encoder = new TextEncoder();
		const max = backend.caps.maxValueBytes;
		const marks = s.form === 'document' || s.form === 'answer';
		let text = '';
		let bytes = 0;
		let marked = false;
		const piece = (chunk: string): Uint8Array => {
			let out = chunk;
			if (marks && !marked && out.includes('</head>')) {
				out = stored_body(out);
				marked = true;
			}
			const encoded = encoder.encode(out);
			bytes += encoded.byteLength;
			text = bytes > max ? '' : text + out;
			return encoded;
		};
		const ended = (code: RefusalCode | null) => {
			s.streaming = false;
			if (code !== null) {
				s.outcome = 'refused';
				s.code = code;
			}
			trace(ctx);
		};
		const out = new ReadableStream<Uint8Array>(
			{
				async pull(controller) {
					let step: ReadableStreamReadResult<Uint8Array>;
					try {
						step = await reader.read();
					} catch (error) {
						settle_none();
						ended('cut');
						controller.error(error);
						return;
					}
					if (!step.done) {
						controller.enqueue(piece(decoder.decode(step.value, { stream: true })));
						return;
					}
					const tail = decoder.decode();
					if (tail !== '') controller.enqueue(piece(tail));
					let code: RefusalCode | null = null;
					if (facts.cut === 'stream_left' || facts.cut === 'stream_card') code = facts.cut;
					else if (facts.cut !== null) code = 'cut';
					else if (facts.reads.perVisitor !== null) code = 'per_visitor_vary';
					else if (bytes > max) code = 'too_large';
					if (code === null && ticket !== null) {
						const leaf = leaf_of(ctx, text, 200, response.headers);
						const resource = s.resource!;
						a_keep(
							ticket.settle(leaf.entry, facts.reads, leaf.tags).then(() => note_written(resource))
						);
						publish_nodes(ctx, leaf_varies(s.walk, keyed_varies_read(facts)));
						s.outcome = 'stored';
						s.code = null;
						ended(null);
					} else {
						settle_none();
						if (code === null) {
							s.outcome = 'not-stored';
							s.code = null;
						}
						ended(code);
					}
					controller.close();
				},
				cancel(reason) {
					ended('stream_left');
					return reader.cancel(reason);
				}
			},
			{ highWaterMark: 0 }
		);
		const headers = new Headers(response.headers);
		headers.delete('content-length');
		return mark(
			ctx,
			new Response(out, { status: response.status, statusText: response.statusText, headers })
		);
	}

	function refresh(resource: Resource, walk: Walk): void {
		if (latest_event_fetch === null || refreshing_keys === null) return;
		const init = inputs_of(walk);
		const url = refresh_url_of(resource);
		if (init === null || url === null) return;
		const key = JSON.stringify([resource.kind, resource.host, resource.id, walk, init, url]);
		if (refreshing_keys.peek(key)?.kind === 'flying') return;
		a_keep(refreshing_keys.get(key));
	}

	function inputs_of(walk: Walk): Record<string, string> | null {
		const headers: Record<string, string> = {};
		const cookies: string[] = [];
		for (const [name, value] of walk) {
			const i = app?.inputs(name, value);
			if (i === undefined) return null;
			Object.assign(headers, i.headers ?? {});
			for (const [c, v] of Object.entries(i.cookies ?? {})) cookies.push(`${c}=${v}`);
		}
		if (cookies.length > 0) headers.cookie = cookies.join('; ');
		return headers;
	}

	async function run_refresh(key: string, signal: AbortSignal): Promise<void> {
		const [, host, , , init, url] = JSON.parse(key) as [
			string,
			string,
			string,
			Walk,
			Record<string, string>,
			string
		];
		const lease_key = `\0og:lease:${fnv1a64(key).toString(36)}`;
		const shared = backend.caps.shared && backend.caps.atomicCompare;
		const lease = `${own_refresh_token}.${clock.mono()}`;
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
				refreshes!.push({
					gone: done,
					run: async () => {
						try {
							if (signal.aborted || latest_event_fetch === null) return;
							const proto = 'https:';
							const res = await latest_event_fetch(`${proto}//${host}${url}`, {
								credentials: 'omit',
								headers: {
									...init,
									'x-ogygia-purpose': 'warm',
									[REFRESH_HEADER]: own_refresh_token
								},
								signal
							});
							await res.body?.cancel();
						} finally {
							done();
						}
					}
				});
			});
		} finally {
			if (shared)
				await backend.meta.delete(lease_key, lease).catch((e: unknown) => {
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
		if (edges.length > 0)
			cleared_page_of_write.set(ctx.event.request, resource_tag(url.host, path).slice(5));
	}

	const fresh_owner: VaryOwner = {
		prefix: FRESH_OWNER_PREFIX,
		cookies: [FRESH_COOKIE],
		persist(request): readonly PersistLine[] {
			const h = cleared_page_of_write.get(request);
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

	async function node_read(ctx: Ctx, key: string): Promise<Response> {
		const s = ctx.state;
		s.outcome = 'node';
		const k = parseKey(key);
		const unknown = () => {
			ctx.facts.grant = 'refused';
			return new Response(null, { status: 204, headers: nodeAnswerHeaders(null, null, []) });
		};
		if (k === null || k === 'bypass' || 'hashed' in k || k.kind !== 'n') return unknown();
		if (s.strip_conflict.length > 0) {
			s.code = 'strip_conflict';
			return unknown();
		}
		const resource: Resource = { kind: 'page', id: k.resource, host: ctx.event.url.host };
		s.resource = resource;
		const e = await need_store().read(resource, k.walk);
		if (e === null) return unknown();
		const tags = [
			resource_tag(resource.host, path_of_id(resource.id)),
			BUILD_TAG,
			app_tag(name),
			...(e.kind === 'node' ? [vary_tag(e.name)] : k.walk.map(([n]) => vary_tag(n)))
		];
		const g = node_grant(resource, e.expires, tags);
		if (g === null) return unknown();
		ctx.facts.edgeTarget = true;
		ctx.facts.grant = g;
		if (e.kind === 'leaf')
			return new Response(null, { status: 204, headers: nodeAnswerHeaders('leaf', null, []) });
		const member = a_of().edgeMember(e.name)?.member ?? walk_stopping_member(e.name);
		return new Response(null, { status: 204, headers: { 'og-node': '1', 'og-vary': member } });
	}

	function node_grant(resource: Resource, expires: number, tags: string[]): Grant | null {
		const fit = fit_tags(tags, budget);
		const now = clock.wall();
		const ttl = Math.floor((expires - now) / 1000);
		if (fit.plan.grant === 'refused' || ttl <= 0) return null;
		const headers: Record<string, string> = {};
		const fresh = { ttl, swr: 0, sie: 0 };
		for (const target of edges) {
			const ok = check_of_target.get(target.name);
			if (ok == null || !ok.ok) return null;
			const life = grant_life(target.caps.freshness, 'none', fresh, now, expires, now);
			Object.assign(
				headers,
				target.grant({
					...life,
					resource,
					until: expires,
					tags: fit.kept,
					node: true,
					esi: false
				} as never)
			);
		}
		return { sMaxage: ttl, swr: 0, sie: 0, until: expires, read: now, headers, tags: fit.kept };
	}

	function walk_nodes(varies: Walk): { member: string; hash: string }[] {
		const nodes: { member: string; hash: string }[] = [];
		for (const [n] of varies) {
			const m = a_of().edgeMember(n) ?? { member: walk_stopping_member(n), hash: '' };
			nodes.push(m);
			if (m.hash === '' || !m.member.includes(';x=')) break;
		}
		return nodes;
	}

	function kv_steps(varies: Walk): NodeStep[] {
		const steps: NodeStep[] = [];
		const hashes: string[] = [];
		for (const [i, m] of walk_nodes(varies).entries()) {
			if (m.hash === '' || !m.member.includes(';x=')) return steps;
			steps.push({ prefix: varies.slice(0, i), hashes: [...hashes], node: m.member });
			hashes.push(m.hash);
		}
		steps.push({ prefix: varies, hashes, node: 'leaf' });
		return steps;
	}

	function publish_nodes(ctx: Ctx, varies: Walk): void {
		const s = ctx.state;
		if (publishing.length === 0 || s.resource === null || s.form !== 'document') return;
		if (dev || a_of().building()) return;
		const { host, id } = s.resource;
		const route_id = ctx.event.route?.id ?? null;
		const steps = kv_steps(varies);
		for (const kv of publishing)
			a_keep(
				kv.nodes.ops(host, route_id, id, steps).then(
					(ops) => {
						if (kv.p.offer(ops)) a_keep(kv.p.idle());
					},
					(e: unknown) =>
						said.once(`publish\0${kv.target}`, () =>
							warn('postrender_publish_failed', { target: kv.target }, e)
						)
				)
			);
	}

	function chain(ctx: Ctx, response: Response, varies: Walk): Response {
		const s = ctx.state;
		if (!ctx.facts.edgeProof || s.resource === null || !edges.some((e) => e.caps.nodes === 'put'))
			return response;
		const resource = s.resource.id;
		const nodes = walk_nodes(varies);
		const hashes = nodes.map((m) => m.hash);
		const at = (depth: number): string =>
			edgeKey('n', resource, varies.slice(0, depth), hashes.slice(0, depth)).slice(2);
		const parts = nodes.map((m, i) => `${m.member};at=${rfc8941_string(at(i))}`);
		if (nodes.length === varies.length) parts.push(`leaf;at=${rfc8941_string(at(nodes.length))}`);
		try {
			response.headers.set('og-chain', parts.join(', '));
			return response;
			// oxlint-disable-next-line ogygia/no-silent-failures -- immutable headers: the answer is rebuilt with the header
		} catch {
			const out = new Response(response.body, response);
			out.headers.set('og-chain', parts.join(', '));
			return out;
		}
	}

	function dt(
		e: Omit<Extract<DevtoolsEventInput, { name: 'server.postrender' }>, 'domain' | 'name'>
	): void {
		app?.devtools({ domain: 'server', name: 'server.postrender', ...e });
	}

	const leaf_fields = (e: PageEntry) => ({
		fresh: {
			ttl: e.fresh.ttl,
			swr: e.fresh.swr,
			sie: e.fresh.sie,
			read: e.read,
			until: Number.isFinite(e.until) ? e.until : null
		},
		tags: [...e.tags],
		bytes: e.body.length
	});

	function devtools_of(ctx: Ctx): void {
		const s = ctx.state;
		if (s.resource === null) return;
		const url = s.path;
		dt({ op: 'lookup', url, resource: s.resource.id });
		dt({ op: 'walk', url, walk: s.walk.map(([n, v]): [string, string] => [n, v]) });
		const o = s.outcome;
		const leaf = s.leaf_for_devtools === null ? {} : leaf_fields(s.leaf_for_devtools);
		if (o === 'hit') dt({ op: 'hit', url, ...leaf });
		else if (o === 'stale-swr' || o === 'stale-sie') dt({ op: 'stale', url, ...leaf });
		else if (o === 'stored') dt({ op: 'stored', url, ...leaf });
		else if (o === 'refused')
			dt({ op: 'refused', url, ...(s.code !== null ? { code: s.code } : {}) });
		if (edges.length > 0)
			dt({ op: 'edge-key', url, key: edge_key_of(s.proof, ctx.facts.edge !== null) });
	}

	async function inspect(ctx: Ctx, form: Form, listed: [string, string][]): Promise<void> {
		const a = a_of();
		const resource = resource_of(ctx, form, listed);
		const url = ctx.event.url.pathname;
		const tree: string[] = [];
		if (backend.keys !== undefined)
			for await (const k of backend.keys(resource.id)) {
				tree.push(k);
				if (tree.length >= DEVTOOLS_TREE_MAX) break;
			}
		dt({ op: 'lookup', url, resource: resource.id, tree });
		const s = need_store();
		const walked = await a.unobserved(() => s.walk(resource, ctx.event.request));
		const names = walked?.names ?? [];
		dt({ op: 'walk', url, walk: names.map((n) => [n, walked!.get(n) ?? null]) });
		const walk_with_values: [string, string][] = [];
		for (const n of names) {
			const v = walked!.get(n);
			if (v === undefined) break;
			walk_with_values.push([n, v]);
		}
		for (let i = 0; i <= walk_with_values.length; i++) {
			const at = await s.read(resource, walk_with_values.slice(0, i));
			if (at === null) break;
			if (at.kind === 'node') dt({ op: 'node', url, vary: at.name });
			else {
				const age = age_of(at.value.fresh, at.value.read, at.value.until, clock.wall());
				if (age !== 'dead')
					dt({ op: age === 'fresh' ? 'hit' : 'stale', url, ...leaf_fields(at.value) });
				break;
			}
		}
	}

	function trace(ctx: Ctx): void {
		const s = ctx.state;
		const route = ctx.event.route?.id ?? ctx.path;
		count(s, route);
		devtools_of(ctx);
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

	function bus_ids(message: string): readonly string[] | '*' {
		if (message === '*') return '*';
		let ids: unknown = null;
		try {
			ids = JSON.parse(message);
			// oxlint-disable-next-line ogygia/no-silent-failures -- a message that does not parse is no list of ids: said just below, and it evicts every id
		} catch {}
		if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) return ids;
		said.once('bus-message', () =>
			warn('postrender_store_failed', { backend: 'bus', op: 'bus message' }, message.slice(0, 80))
		);
		return '*';
	}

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
					const by = evict_started_by.get(sel) ?? ('tags' in sel && sel.inbound ? 'inbound' : null);
					await fan_out(by ?? (sel as never), sel, resources);
				}
			});
			purges = purger({ edges, backend, owner: life, waitUntil: (w) => a.keepAlive(w) });
			publishing = kv_edges.map(({ target, lease }) => ({
				target: target.name,
				p: publisher({
					name: target.name,
					app: name,
					store: kvs_store(target),
					lease,
					owner: life,
					...(target.caps.kvBytes === undefined ? {} : { kvBytes: target.caps.kvBytes })
				}),
				nodes: new RouteNodes(name, build8(version))
			}));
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
			refreshes = queue<RefreshJob>({
				name: 'postrender refresh',
				max: options.refreshConcurrency ?? BACKGROUND_RENDERS,
				owner: life,
				start: (job, place) => {
					// oxlint-disable-next-line ogygia/no-silent-failures -- the place is given back whatever the render did
					void job.run().finally(() => place.release());
				},
				stale: (job) => job.gone()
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
					void local(bus_ids(message)).catch((e) =>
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
						(c) => {
							check_of_target.set(target.name, c);
							say_cert_problems();
						},
						(error: unknown) =>
							check_of_target.set(target.name, {
								ok: false,
								code: 'check_failed',
								detail: String(error)
							})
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
			const url = ctx.event.url;
			const at_node_url = url.pathname.endsWith(
				`${a_of().endpoint().replace(/\/+$/, '')}/postrender/node`
			);
			const key = at_node_url ? url.searchParams.get('key') : request.headers.get('og-key');
			if (!at_node_url && key === null && !request.headers.has('og-rid')) return;
			const proven = proof.prove(request, ctx.event.platform);
			ctx.state.proof = proven;
			ctx.facts.edgeProof = proven.ok;
			const edge = read_edge_headers(request.headers, proven.ok);
			const conflict = strip_overlap(edge.strip, a_of().listedQueryNames());
			if (conflict.length > 0) {
				ctx.state.strip_conflict = conflict;
				const params = conflict.join(', ');
				said.once(`strip\0${params}`, () => warn('postrender_strip_conflict', { params }));
			}
			if (at_node_url) {
				const path = url.searchParams.get('path');
				const canonical =
					key !== null &&
					path !== null &&
					url.search === new URL(node_url('', key, path), 'http://x').search;
				if (!proven.ok || !canonical || request.method !== 'GET') return NODE_URL_NOT_FOUND();
				return node_read(ctx, key);
			}
			if (!proven.ok) {
				if (key !== null && clock.mono() - last_unproven >= UNPROVEN_SAY_INTERVAL_MS) {
					last_unproven = clock.mono();
					warn('postrender_edge_unproven', {});
				}
				return;
			}
			if (edge.rid !== null && edge.rid !== '') log_gap.miss(edge.rid);
			if (key === null || key === NO_CACHE) return;
			const k = parseKey(key);
			if (k === null || k === 'bypass' || 'hashed' in k) return;
			if (k.kind === 'n') return node_read(ctx, key);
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
			latest_event_fetch = event.fetch;
			if (edges.length > 0) facts.edgeTarget = true;
			if (request.headers.get(REFRESH_HEADER) === own_refresh_token) own_refresh.add(facts);
			const form = form_of(ctx);
			s.form = form;
			s.path = event.url.pathname;
			const policy = route_of(ctx, form);
			s.policy = policy;
			s.fresh = resolve_fresh(options.fresh, policy.fresh).fresh;
			const { listed, unlisted } = a.listedQuery(event.url);
			const other_query_params =
				form === 'hole'
					? []
					: unlisted.filter(
							(n) =>
								!(form === 'data' && n === 'x-sveltekit-invalidated') &&
								!(form === 'remote' && n === 'payload')
						);
			const bypass = request.headers.get('og-key') === NO_CACHE && facts.edgeProof;
			const input: RequestInput = {
				method: method_of(request.method),
				kind: form === 'document' ? 'page' : form,
				query: query_of(other_query_params.length, listed.length),
				private: facts.private,
				building: a.building(),
				route: policy.route,
				form: form === 'remote' || form === 'hole' || policy.forms.includes(form),
				credentials: a.credentialed(request),
				bypass,
				dev: dev && !a.building()
			};
			const plan = REQUEST.decide(input);
			s.plan = plan;
			facts.storable = plan.storable;
			if (plan.store && facts.sources === null) facts.sources = [];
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
				if (form === 'hole' && facts.private && plan.teach === null) {
					s.outcome = 'refused';
					s.code = 'session_capability';
				}
				if (facts.private && form === 'document')
					await inspect(ctx, form, listed).catch((e: unknown) =>
						said.once('devtools', () =>
							warn('postrender_store_failed', { backend: backend.name, op: 'devtools read' }, e)
						)
					);
				return;
			}
			if (plan.store) a.observeReads(event);
			const resource = resource_of(ctx, form, listed);
			s.resource = resource;
			s.read = clock.wall();
			const got = await need_store().get(resource, request, request.signal);
			s.ms.lookup = clock.mono() - s.ms.at;
			if (got === STALE) {
				s.visitor_left = true;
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
			if (s.visitor_left) return;
			if (!plan.serve || s.resource === null) return mark(ctx, response);
			const ticket = s.ticket;
			const stale = stale_kept_for_failed_render.get(facts);
			const settle_none = () => {
				if (ticket !== null) a_keep(ticket.settle(null, facts.reads, []));
			};
			s.ms.render = clock.mono() - s.ms.at - s.ms.lookup;
			if (response.status === 404 || response.status === 410) {
				settle_none();
				refuse(ctx, 'status');
				await need_store()
					.evict({ resource: s.resource })
					.catch((e) => warn('postrender_evict_failed', { what: s.resource!.id }, e));
				return mark(ctx, response);
			}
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
			if (facts.streamed) return streamed(ctx, response, ticket);
			const before = refused_before_body({
				status: response.status,
				headers: response.headers,
				form: s.form,
				app: facts.appCacheControl,
				per_visitor: facts.reads.perVisitor,
				cut: facts.cut,
				streamed: false
			});
			if (before !== null) {
				settle_none();
				refuse(ctx, before.code, before.vary);
				return mark(ctx, response);
			}
			if (a_of().persisted(event.request).length > 0) {
				settle_none();
				refuse(ctx, 'personal');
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
			const t_write = clock.mono();
			const leaf = leaf_of(
				ctx,
				html,
				redirect ? (response.status as 301 | 308) : 200,
				response.headers
			);
			const { modes, tags } = leaf;
			const entry = await leaf.entry;
			const body = entry.body;
			if (ticket !== null) {
				const resource = s.resource;
				a_keep(
					ticket.settle(entry, facts.reads, tags).then(() => {
						note_written(resource);
					})
				);
				s.outcome = 'stored';
				s.leaf_for_devtools = entry;
			} else s.outcome = 'not-stored';
			s.ms.write = clock.mono() - t_write;
			if (modes.serve) {
				facts.grant = 'refused';
				const stitched = await stitch_html(body, (endpoint) => ctx.renderHole(endpoint));
				return mark(ctx, new Response(stitched, { status: 200, headers: response.headers }));
			}
			const varies = leaf_varies(s.walk, keyed_varies_read(facts));
			await grant(ctx, entry, varies, modes.edge);
			publish_nodes(ctx, varies);
			const out = chain(ctx, entry_response(entry, event.request), varies);
			response.headers.forEach((v, k) => {
				if (!out.headers.has(k) && k !== 'content-length') out.headers.set(k, v);
			});
			return mark(ctx, out);
		},
		done(ctx: Ctx) {
			if (!ctx.state.streaming) trace(ctx);
		},
		async invalidate(tags: string[]) {
			const s = need_store();
			const sel = { tags, inbound: true as const };
			evict_started_by.set(sel, 'inbound');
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
			const via = latest_event_fetch;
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
				published: Object.fromEntries(publishing.map((kv) => [kv.target, kv.p.published()])),
				views: Object.fromEntries(views_taken_by_target)
			};
		},
		async probe(o: ProbeOptions): Promise<ProbeReport> {
			const checks: ProbeReport['checks'][number][] = [];
			for (const target of edges) {
				const c = check_of_target.get(target.name);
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
			const log = target?.caps.log;
			const gap = log?.requestId === 'record' ? log_gap : null;
			const read = read_log_batch(batch.lines, log);
			const { hits, lost } = read;
			const dropped = { ...read.dropped };
			for (const hit of hits) if (hit.cache === 'origin') gap?.seen(hit.id);
			let exposed = 0;
			if (app !== null) {
				const a = app;
				try {
					exposed = await hand_on(read, (h, o) => a.views.ingest(h, o));
				} catch (error) {
					dropped.core = (dropped.core ?? 0) + hits.length;
					said.once('views', () =>
						warn('postrender_store_failed', { backend: 'views', op: 'ingest' }, error)
					);
				}
			}
			const name = batch.target;
			const was = views_taken_by_target.get(name);
			const matched = gap === null ? null : gap.matched();
			const sum = { ...was?.dropped };
			for (const [k, v] of Object.entries(dropped) as [ViewDrop, number][])
				sum[k] = (sum[k] ?? 0) + v;
			views_taken_by_target.set(name, {
				lines: (was?.lines ?? 0) + batch.lines.length,
				records: (was?.records ?? 0) + hits.length,
				exposed: (was?.exposed ?? 0) + exposed,
				dropped: sum,
				lost: (was?.lost ?? 0) + lost,
				matched,
				lastAt: hits.length > 0 ? clock.wall() : (was?.lastAt ?? null)
			});
			if (gap?.short())
				said.once(`gap\0${name}`, () =>
					warn('postrender_view_log_gap', {
						target: name,
						ratio: Math.round(matched! * 1000) / 1000
					})
				);
			return { lines: batch.lines.length, records: hits.length, exposed, dropped, lost };
		}
	};

	(plugin as Postrender & { [INTERNALS]: Internals })[INTERNALS] = {
		purger: () => purges,
		published: async () => {
			await Promise.all(publishing.map((kv) => kv.p.idle()));
		},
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

function leaf_varies(walk: Walk, read: Walk): Walk {
	const out = [...walk];
	for (const pair of read) if (!out.some(([n]) => n === pair[0])) out.push(pair);
	return out;
}

const rfc8941_string = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

const walk_stopping_member = rfc8941_string;

const NODE_URL_NOT_FOUND = (): Response =>
	new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });

function keyed_varies_read(facts: RequestFacts): Walk {
	const out: (readonly [string, string])[] = [];
	for (const [n, v] of facts.reads.varies ?? []) if (v !== null) out.push([n, v]);
	return out;
}

/** A hole's resource id (§17.2): its region id and the hash of what its capability signs, without
 *  the signature, the expiry and the key (they change with every re-render of its shell). */
export function hole_id(params: URLSearchParams): string {
	const signed = [...params]
		.filter(([k]) => k !== 'exp' && k !== 'sig' && k !== 'k' && k !== 'renew')
		.sort(([a], [b]) => by_name(a, b));
	return `${params.get('id') ?? ''}#${fnv1a64(JSON.stringify(signed)).toString(36)}`;
}

function refresh_url_of(resource: Resource): string | null {
	if (resource.kind === 'hole' || resource.id.includes('#')) return null;
	return resource.id;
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

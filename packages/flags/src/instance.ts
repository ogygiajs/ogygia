/**
 * `defineFlags()`: the instance, its declarations, its vary owner (§5.1), the read (§5.2), recording
 * at the answer (§9.1), views and exposures (§15), QA (§16), observability (§17) and its lifecycle
 * (§18).
 *
 * @internal
 *
 * @packageDocumentation
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestEvent } from '@sveltejs/kit';
import {
	clock,
	defining,
	flights,
	outbox,
	policy,
	random,
	say,
	scope,
	STALE,
	type Outbox,
	type Policy,
	type Run,
	type Say,
	type Scope
} from '@ogygia/machine';
import type {
	Carrier,
	PersistLine,
	ServerApp,
	VaryOwner,
	VaryOwnerHandle,
	VidMint,
	View
} from '@ogygia/core/plugin';
import { isDevServer, ownerHandle } from '@ogygia/core/plugin/utils';
import type { READ as CORE_READ } from '@ogygia/core/server';
import { warn } from './messages.ts';
import { MEMBERS_KEY } from './members-id.ts';
import {
	covers,
	floor,
	holdouts_of,
	hundredths,
	program_of,
	purity,
	query_of,
	type Decl,
	type LayerDecl,
	type Shape
} from './model.ts';
import { decide_program } from './pure-core.ts';
import { split_moves } from './split.ts';
import type { EdgeManifest } from './pure.ts';
import { forcing_line, OVERRIDES, qa_value, ttl_ms, type OverridesConfig } from './overrides.ts';
import { BUDGET_MS, builtin_of, handles, Session, type Inst } from './session.ts';
import { encode, STORED, week_of, type StoredConfig } from './stored.ts';
import { CHANGED, RECORD } from './tables.ts';
import {
	FORCED,
	MEMBER,
	type Adapter,
	type BucketBy,
	type Decision,
	type DefineFlagsOptions,
	type Explained,
	type FlagEvent,
	type FlagInfo,
	type FlagMetric,
	type Flags,
	type ExposureEvent,
	type Handles,
	type Keep,
	type Needs,
	type QaLinkOptions,
	type RecordIO,
	type TrackEvent,
	type TraitSchemas
} from './types.ts';
import {
	b64url,
	ENTRY_RE,
	exact_text,
	fail,
	HEADER_RE,
	fnv1a64_36,
	ID_RE,
	is_dev,
	NAME_RE,
	NS_RE,
	said,
	time_of,
	VARIANT_RE
} from './util.ts';

/** How exposure and track batches are retried (§18). */
export const FLAGS_SEND: Policy = policy({
	attempts: 3,
	backoff: [250, 1000],
	jitter: 0.2,
	deadline: 10_000
});
/** The members load's bound (§4.3 item 4, #126): a constant, not an option. */
export const MEMBERS_BOUND_MS = 10_000;

/** What the members module exports: each declaring module by id, imported on its own, and in dev
 *  the committed catalog snapshot (`flags.catalog.json`, §17.4) when the app has one. */
export type MembersModule = {
	readonly modules: Readonly<Record<string, () => Promise<unknown>>>;
	readonly snapshot?: unknown;
};
function registered_members(): Promise<MembersModule> {
	const load = (globalThis as Record<symbol, unknown>)[Symbol.for(MEMBERS_KEY)];
	if (typeof load !== 'function')
		return Promise.reject(
			new Error('no members module: list `flags()` from @ogygia/flags/vite in the Vite config')
		);
	return (load as () => Promise<MembersModule>)();
}
/** A members load: `complete`, or `incomplete` with the modules still evaluating at the bound. */
export type MembersLoad =
	| { readonly state: 'complete' }
	| { readonly state: 'incomplete'; readonly pending: readonly string[] };

const READ = Symbol.for('ogygia.read') as typeof CORE_READ;

/** The instance behind a `Flags` value. */
export const INSTANCE: unique symbol = Symbol.for('ogygia.flags.instance');

const LOADING = new AsyncLocalStorage<FlagsInstance>();

const DECLS = new WeakMap<
	object,
	{
		inst: FlagsInstance;
		decl: Decl;
		as: 'flag' | 'withValue' | 'assignment' | 'pick';
		map?: Record<string, unknown>;
	}
>();

const DEFAULT_SAMPLE = { min: 2000, p: 0.001 };
const TRACK_MAX = 25;
const TRACK_MS = 2000;

const BUFFER_STEPS = { idle: ['buffering'], buffering: ['idle'] } as const;
type BufferRun = Run<{ idle: {}; buffering: {} }, typeof BUFFER_STEPS>;

const BUFFER = $machine<{ idle: {}; buffering: {} }>()({
	name: 'flags exposure buffer',
	initial: 'idle',
	steps: BUFFER_STEPS
});

function make_buffer(): BufferRun {
	return $machine.$run(BUFFER);
}

type Batch = { readonly id: string; readonly events: readonly FlagEvent[] };

/** One `track` adapter's buffer and delivery (§15, §18). */
export class Sink {
	readonly adapter: Adapter;
	readonly run: BufferRun = make_buffer();
	readonly box: Outbox<Batch>;
	readonly max: number;
	readonly ms: number;
	events: FlagEvent[] = [];
	readonly #inst: FlagsInstance;

	constructor(inst: FlagsInstance, adapter: Adapter) {
		this.#inst = inst;
		this.adapter = adapter;
		const t = (
			adapter as {
				track: {
					batch?: { max?: number; ms?: number };
					send: (
						e: readonly FlagEvent[],
						io: { signal: AbortSignal; idempotencyKey: string }
					) => Promise<void>;
				};
			}
		).track;
		this.max = t.batch?.max ?? TRACK_MAX;
		this.ms = t.batch?.ms ?? TRACK_MS;
		this.box = outbox<Batch>({
			name: `flags track ${adapter.name}`,
			send: (b, signal) => t.send(b.events, { signal, idempotencyKey: b.id }),
			id: (b) => b.id,
			retry: FLAGS_SEND,
			inOrder: true,
			waitUntil: (work) => inst.app_or_null()?.keepAlive(work),
			giveUp: (_b, e) =>
				inst.health.once(`${adapter.name}:exposure`, () =>
					warn('flags_exposure_failed', { adapter: adapter.name }, e)
				)
		});
	}

	put(e: FlagEvent): void {
		this.events.push(e);
		if (this.events.length >= this.max) return this.flush();
		if (this.run.$kind === 'idle') {
			this.run.$go('buffering');
			this.#inst.scope.timeout(() => this.flush(), this.ms);
		}
	}

	flush(): void {
		if (this.run.$kind === 'buffering') this.run.$go('idle');
		const events = this.events;
		if (events.length === 0) return;
		this.events = [];
		const id = fnv1a64_36(events.map((e) => e.id).join(','));
		// oxlint-disable-next-line ogygia/no-silent-failures -- put never rejects: a batch it gives up on is said by giveUp (flags_exposure_failed)
		void this.box.put({ id, events }).then((ok) => {
			if (ok) this.#inst.health.ok(`${this.adapter.name}:exposure`);
		});
	}
}

/** The public object's methods, on the instance. */
export class FlagsInstance implements Inst {
	readonly id: string;
	readonly prefix: string;
	readonly adapters: readonly Adapter[];
	readonly overrides: OverridesConfig | undefined;
	readonly stored: StoredConfig | undefined;
	readonly traits: TraitSchemas;
	readonly budget: number;
	readonly dev: boolean;
	/** The `header` option's field name, lowercase (§15.2); null when off. */
	readonly header: string | null;
	readonly health: Say = say();
	readonly scope: Scope = scope();
	readonly options: DefineFlagsOptions<TraitSchemas, string>;
	readonly owner: VaryOwner;
	readonly decls: Map<string, Decl> = new Map();
	readonly layers: Map<string, LayerDecl> = new Map();
	readonly sinks: Sink[] = [];
	/** Assignment specs seen, by name: their carriers need sticky and revision (bounded). */
	readonly assigned: Map<string, { sticky: boolean; revision: number }> = new Map();
	/** Track names seen (dev, `flags_metric_untracked`). */
	readonly tracked: Set<string> = new Set();
	readonly #sessions = new WeakMap<Request, Session>();
	/** The roots whose answer left before any read made their session. */
	readonly #answered = new WeakSet<Request>();
	readonly #vendor_handles: readonly (Handles | undefined)[];
	readonly #ratio: Map<
		string,
		{
			counts: Map<string, number>;
			next: number;
			weights: readonly number[];
			variants: readonly string[];
		}
	> = new Map();
	#app: ServerApp<unknown> | null = null;
	/** The adapters' work for the handle that wired this instance last. */
	#wiring: Scope | null = null;
	/** Sees each event as it is queued (`testRequest`'s `end()`). */
	events_hook: ((e: FlagEvent) => void) | null = null;
	/** The mint rule `testRequest`'s handle is made with (core's default when null); a rig sets one
	 *  that asks consent, for a visitor core gives no id. */
	test_mint: VidMint | null = null;
	#members_loader: () => Promise<MembersModule>;
	/** The members load completed: every module the analysis found has declared (§4.3 item 4). */
	#members_built = false;
	readonly #members;

	constructor(options: DefineFlagsOptions<TraitSchemas, string>) {
		this.options = options;
		const id = options?.id as unknown;
		if (typeof id !== 'string' || !ID_RE.test(id)) fail('flags_id_invalid', { id: String(id) });
		this.id = id;
		this.prefix = `flag@${id}:`;
		this.dev = is_dev();
		const header = options.header as unknown;
		if (
			header !== undefined &&
			header !== false &&
			(typeof header !== 'string' || !HEADER_RE.test(header))
		)
			fail('flags_name_invalid', { what: 'header', value: String(header) });
		this.header = typeof header === 'string' ? header.toLowerCase() : null;
		this.traits = options.traits ?? {};
		this.budget = options.budget ?? BUDGET_MS;
		const names = new Set<string>();
		for (const a of options.adapters ?? []) {
			if (names.has(a.name)) fail('flags_adapter_name_taken', { name: a.name });
			names.add(a.name);
			const dc = (a as { decide?: { request?: false; needs?: Needs } }).decide;
			if (dc?.request !== false) continue;
			if (a.when) fail('flags_adapter_read_request', { adapter: a.name, read: '`when`' });
			if (dc.needs !== undefined && dc.needs !== 'none')
				fail('flags_adapter_read_request', { adapter: a.name, read: `\`needs: '${dc.needs}'\`` });
		}
		this.adapters = options.adapters ?? [];
		this.overrides = this.adapters
			.map((a) => (a as { [OVERRIDES]?: OverridesConfig })[OVERRIDES])
			.find((c) => c !== undefined);
		this.stored = this.adapters
			.map((a) => (a as { [STORED]?: StoredConfig })[STORED])
			.find((c) => c !== undefined);
		this.#vendor_handles = this.adapters
			.filter((a) => (a as { decide?: unknown }).decide && builtin_of(a) === undefined)
			.map((a) => (a as { decide: { handles?: Handles } }).decide.handles);
		this.#members_loader = registered_members;
		this.#members = this.scope.adopt(
			flights({
				name: 'flags members',
				run: () => this.#load_members(),
				keep: (r) => (r.state === 'complete' ? Infinity : 0)
			})
		);
		this.owner = this.#make_owner();
		this.scope.defer(() => this.#wiring?.close());
		if (this.dev) this.scope.defer(() => this.#untracked());
		defining()?.defer(() => this.scope.close());
		for (const a of this.adapters) {
			const t = (a as { track?: unknown }).track;
			if (t) this.sinks.push(new Sink(this, a));
		}
	}

	get app(): ServerApp<unknown> {
		if (!this.#app) throw new Error('flags: the instance is not wired');
		return this.#app;
	}

	app_or_null(): ServerApp<unknown> | null {
		return this.#app;
	}

	/** The session of `request`'s chain, if one was made. */
	session_if(request: Request): Session | undefined {
		const app = this.#app;
		return app ? this.#sessions.get(app.requestOrigin(request).root) : undefined;
	}

	declared(name: string): Decl | undefined {
		return this.decls.get(name);
	}

	/** Replaces how the members module is imported (tests and the rigs). */
	set_members_loader(load: () => Promise<MembersModule>): void {
		this.#members_loader = load;
		this.#members_built = false;
		this.#members.drop(() => true);
	}

	metric(m: FlagMetric): void {
		const sink = this.options.metrics;
		if (!sink) return;
		try {
			sink(m);
		} catch (e) {
			this.health.once('metrics', () => warn('flags_metrics_failed', e));
		}
	}

	declare(d: Decl): void {
		const had = this.decls.get(d.name);
		if (had && !this.dev) fail('flags_name_taken', { name: d.name, id: this.id });
		const from_a_module_the_analysis_missed =
			!had && this.#members_built && LOADING.getStore() !== this;
		if (from_a_module_the_analysis_missed)
			this.health.once(`unbuilt:${d.name}`, () => said('flags_member_unbuilt', { name: d.name }));
		const p = purity(d, this.#vendor_handles);
		d.pure = p.pure;
		if (!p.pure) d.why = p.why;
		d.keep = keep_of(d.sticky, p.pure);
		if (d.kind !== 'assignment') d.program = program_of(d);
		if (d.layer) {
			const ranges = d.layer.decl.ranges;
			const at = ranges.findIndex((r) => r.name === d.name);
			if (at >= 0) ranges.splice(at, 1);
			for (const r of ranges)
				if (d.layer.from < r.to && r.from < d.layer.to)
					fail('flags_layer_overlap', { layer: d.layer.decl.name, name: d.name, with: r.name });
			ranges.push({ name: d.name, from: d.layer.from, to: d.layer.to });
		}
		this.decls.set(d.name, d);
	}

	session_of(event: { request: Request }): Session | null {
		const app = this.#app;
		if (!app) {
			if (is_dev()) said('flags_not_wired', { id: this.id });
			this.health.once('not-wired', () => said('flags_not_wired', { id: this.id }));
			return null;
		}
		const o = app.requestOrigin(event.request);
		let s = this.#sessions.get(o.root);
		if (!s) {
			const ev =
				o.kind === 'stranger'
					? (event as RequestEvent)
					: (app.eventOf(o.root) ?? (event as RequestEvent));
			s = new Session(this, o.root, o.kind, o.id, ev);
			if (this.#answered.has(o.root)) s.life.$go('answered');
			this.#sessions.set(o.root, s);
		}
		return s;
	}

	/** The members load (§4.3 item 4): once per instance when complete, again when not. */
	async members(): Promise<MembersLoad> {
		if (LOADING.getStore() === this)
			fail('flags_catalog_in_declaration', { modules: 'the members load itself' });
		const r = await this.#members.get();
		return r === STALE ? { state: 'incomplete', pending: [] } : (r as MembersLoad);
	}

	async #load_members(): Promise<MembersLoad> {
		const child = this.scope.child();
		child.timeout(() => child.close(), MEMBERS_BOUND_MS);
		const pending = new Set<string>();
		let snapshot: unknown;
		const r = $await(
			child.task(() =>
				LOADING.run(this, async () => {
					let m: MembersModule;
					try {
						m = await this.#members_loader();
					} catch (e) {
						this.health.once('members', () =>
							warn('flags_adapter_failed', { adapter: 'members module' }, e)
						);
						return 'unbuilt' as const;
					}
					snapshot = m.snapshot;
					const entries = Object.entries(m.modules ?? {});
					for (const [id] of entries) pending.add(id);
					await Promise.all(
						entries.map(async ([id, load]) => {
							await load().catch((e: unknown) =>
								this.health.once(`members:${id}`, () =>
									warn('flags_adapter_failed', { adapter: `members module ${id}` }, e)
								)
							);
							pending.delete(id);
						})
					);
					return 'done' as const;
				})
			),
			{ state: 'incomplete', pending: [...pending] } satisfies MembersLoad
		);
		child.close();
		if (r === 'unbuilt') return { state: 'incomplete', pending: [] };
		if (r === 'done') {
			this.#members_built = true;
			if (this.dev) this.#split_against(snapshot);
		}
		return { state: 'complete' };
	}

	/** "In dev, only `checkSplit` runs, once per dev-server start, against the committed snapshot:
	 *  no vendor and no network, and `flags_split_moved` is a warning." */
	#split_against(snapshot: unknown): void {
		const previous = (snapshot as { instances?: Record<string, unknown> } | null | undefined)
			?.instances?.[this.id];
		if (!Array.isArray(previous)) return;
		const current = [...this.decls.values()].map(info_of);
		for (const m of split_moves(previous as FlagInfo[], current, clock.wall()))
			this.health.once(`split:${m.flag}:${m.change}`, () =>
				warn('flags_split_moved', { flag: m.flag, change: m.change })
			);
	}

	/** Each declared metric no `track` call named this dev session (§7.5), said once. */
	#untracked(): void {
		const metrics = new Set<string>();
		for (const d of this.decls.values()) for (const m of d.metrics ?? []) metrics.add(m);
		for (const m of metrics)
			if (!this.tracked.has(m)) warn('flags_metric_untracked', { metric: m });
	}

	/** Decides `members` and notes what the caller is given of each: its variant, and its payload
	 *  too for a `withValue` or when the caller gets the whole `Decision` (`gives: 'decision'`). */
	async read_decisions(
		event: { request: Request },
		members: Readonly<Record<string, object | undefined>>,
		gives: 'value' | 'decision'
	): Promise<Record<string, Decision | undefined>> {
		const app = this.#app;
		if (app?.building()) fail('flags_read_while_prerendering', { where: 'a prerendered page' });
		const out: Record<string, Decision | undefined> = {};
		const by_inst = new Map<FlagsInstance, [string, ReturnType<typeof entry_of>][]>();
		for (const [k, m] of Object.entries(members)) {
			if (m === undefined) {
				out[k] = undefined;
				continue;
			}
			const e = entry_of(m);
			const list = by_inst.get(e.inst) ?? [];
			list.push([k, e]);
			by_inst.set(e.inst, list);
		}
		await Promise.all(
			[...by_inst].map(async ([inst, list]) => {
				const got = await inst.#decide_own(
					event,
					list.map(([, e]) => e.decl)
				);
				list.forEach(([k], i) => (out[k] = got[i]));
				inst.#note(
					event,
					list.map(([, e]) => ({
						decl: e.decl,
						payload: gives === 'decision' || e.as === 'withValue'
					})),
					got
				);
			})
		);
		return out;
	}

	async #decide_own(event: { request: Request }, decls: Decl[]): Promise<Decision[]> {
		const s = this.session_of(event);
		if (!s) return decls.map((d) => floor_decision(d));
		if (s.life.$kind === 'ended') {
			warn('flags_read_after_end', { id: this.id });
			return decls.map((d) => s.peek(d.name) ?? s.floor_only(d));
		}
		await s.members();
		const got = await Promise.all(decls.map((d) => s.decide(d)));
		for (const d of decls)
			if (d.kind === 'assignment') {
				this.assigned.delete(d.name);
				this.assigned.set(d.name, { sticky: d.sticky, revision: d.revision });
				if (this.assigned.size > 4096) this.assigned.delete(this.assigned.keys().next().value!);
			}
		if (s.life.$kind === 'answered') this.#late(s, decls, got);
		return got;
	}

	/** A decision that would record after its answer left is said (`state_after_answer`), whether it
	 *  records through `og-a` or an adapter's `record` step. */
	#late(s: Session, decls: Decl[], got: Decision[]): void {
		const recorder = s.jar() !== undefined || this.adapters.some((a) => a.record !== undefined);
		if (!recorder) return;
		const shared = this.app.reads(s.root).perVisitor === null;
		decls.forEach((d, i) => {
			if (this.#records(s, got[i]!, d, shared)) this.app.lateState(s.root, this.owner, d.name);
		});
	}

	/** Whether the answer records `d` (§9.1): its `og-a` entry and every adapter's `record` step. */
	#records(s: Session, d: Decision, decl: Decl, shared: boolean): boolean {
		const e = s.jar()?.entry(d.name);
		const week = s.week();
		const changed = !e || e.variant !== d.variant || e.revision !== d.revision;
		const week_stale = !changed && e!.week < week;
		const near_idle = week_stale && week - e!.week > (this.stored?.idleWeeks ?? 8) - 1;
		const by = s.qa() ? 'override' : d.by;
		return RECORD.decide({
			sticky: d.sticky,
			pure: decl.pure && !changed_by_adapter(by),
			by,
			chain: s.kind,
			changed,
			week_stale,
			answer_shared: shared,
			near_idle
		});
	}

	/** "Each read notes the member's vary into the render's read set: with its value when it can be
	 *  recomputed before a render, as a per-visitor read when it cannot (an override)." A payload
	 *  the caller is given is noted beside it, at the fallback too when another visitor of the same
	 *  variant could be given another one. */
	#note(
		event: { request: Request },
		entries: { decl: Decl; payload: boolean }[],
		got: (Decision | undefined)[]
	): void {
		const app = this.#app;
		if (!app) return;
		const note = (vary: string, value: string | undefined): void =>
			value === undefined ? app.vary(event.request, vary) : app.vary(event.request, vary, value);
		entries.forEach((e, i) => {
			const d = got[i]!;
			const vary = `${this.prefix}${e.decl.name}`;
			const payload = e.payload && this.#payload_varies(e.decl);
			const per_visitor = payload && e.decl.kind === 'assignment';
			note(vary, d.recomputable && !per_visitor ? d.variant : undefined);
			if (payload && !per_visitor) note(`${vary}~v`, payload_hash(d.value));
		});
	}

	/** Whether two visitors of one variant of `d` can be given two payloads: an adapter could answer
	 *  it. A declared flag's page is then keyed by the payload too. An assignment is declared by the
	 *  page itself, so nothing can ask the adapter for its payload before the render: its page is
	 *  per visitor. */
	#payload_varies(d: Decl): boolean {
		return this.#vendor_handles.some((h) => covers(h, d.name));
	}

	#make_owner(): VaryOwner {
		const cookies = (): string[] => this.adapters.flatMap((a) => a.cookies ?? []);
		const bypass = (): string[] => {
			const c = this.overrides?.cookie;
			return typeof c === 'string' ? [c] : [];
		};
		return {
			prefix: this.prefix,
			get cookies() {
				return cookies();
			},
			recompute: (request, vary) => {
				const name = this.#flag_name_of(vary);
				return name === undefined ? undefined : this.#recompute(request, name);
			},
			carrier: (vary) => {
				const name = this.#flag_name_of(vary);
				return name === undefined ? undefined : this.#carrier(name);
			},
			changesAt: (vary) => {
				const name = this.#flag_name_of(vary);
				return name === undefined ? undefined : this.#changes_at(name);
			},
			inputs: (vary, value) => {
				const name = this.#flag_name_of(vary);
				return name === undefined ? undefined : this.#inputs(name, value);
			},
			get bypass() {
				return bypass();
			},
			persist: (request) => this.#persist(request),
			headers: (request, varies) => this.#headers(request, varies),
			viewed: (view, varies) => this.#viewed(view, varies),
			wire: (app, owner) => this.#wire(app, owner)
		};
	}

	/** The flag's name (with `~v` for its payload) of a vary this instance owns. */
	#flag_name_of(vary: string): string | undefined {
		return vary.startsWith(this.prefix) ? vary.slice(this.prefix.length) : undefined;
	}

	async #recompute(request: Request, name: string): Promise<string | undefined> {
		const payload = name.endsWith('~v');
		const base = payload ? name.slice(0, -2) : name;
		const s = this.session_of({ request });
		if (!s) return undefined;
		await s.members();
		s.walked();
		const d = this.decls.get(base) ?? s.decls.get(base);
		if (!d) {
			const spec = this.assigned.get(base);
			if (!spec?.sticky || payload) return undefined;
			const e = s.jar()?.entry(base);
			if (!e || e.revision !== spec.revision) return undefined;
			s.entry_decision(base, e.variant, spec.revision);
			return e.variant;
		}
		const dn = await this.#app!.unobserved(() => s.decide(d));
		if (!dn.recomputable) return undefined;
		return payload ? payload_hash(dn.value) : dn.variant;
	}

	#carrier(name: string): Carrier | undefined {
		const payload = name.endsWith('~v');
		const d = this.decls.get(payload ? name.slice(0, -2) : name);
		if (d && this.same_for_everyone(d)) return { hop: true, same: true };
		if (payload) return { hop: true };
		if (d) {
			if (d.pure && d.program)
				return {
					hop: true,
					edge: [{ pure: d.program as never, key: { cookie: 'og-vid', mint: { days: 400 } } }]
				};
			return { hop: true };
		}
		const a = this.assigned.get(name);
		if (a?.sticky && this.stored)
			return {
				hop: true,
				edge: [{ cookie: this.stored.cookie, entry: name, revision: a.revision }]
			};
		return undefined;
	}

	/** Whether `d` is decided the same for every request at one time: no split, rule, eligibility,
	 *  layer, traffic or holdout, not sticky, and every adapter that could answer it says
	 *  `request: false`. An override still decides it per visitor. */
	same_for_everyone(d: Decl): boolean {
		if (d.kind === 'assignment' || d.sticky || d.keep === 'record') return false;
		if (d.shape.t !== 'none' || d.rule || d.eligible || d.layer) return false;
		if ((d.traffic !== undefined && d.traffic < 100) || holdouts_of(d).length > 0) return false;
		const q = query_of(d, false);
		return this.adapters.every((a) => {
			const kind = builtin_of(a);
			if (kind !== undefined) return true;
			const dc = (a as { decide?: { request?: false; handles?: Handles } }).decide;
			return !dc || dc.request === false || !handles(dc.handles, q);
		});
	}

	#changes_at(name: string): number | undefined {
		return this.changes_at(name, clock.wall());
	}

	/** The next schedule boundary of `name` after `now` (§7.4). */
	changes_at(name: string, now: number): number | undefined {
		const s = this.decls.get(name.endsWith('~v') ? name.slice(0, -2) : name)?.schedule;
		if (!s) return undefined;
		if (s.start !== undefined && now < s.start) return s.start;
		if (s.end !== undefined && now < s.end) return s.end;
		return undefined;
	}

	#inputs(name: string, value: string): { cookies?: Readonly<Record<string, string>> } | undefined {
		const payload = name.endsWith('~v');
		const d = this.decls.get(payload ? name.slice(0, -2) : name);
		if (payload) return d && value === payload_hash(d.fallback) ? {} : undefined;
		const c = this.stored;
		if (!d || !c || !d.sticky || d.keep !== 'record' || !d.variants.includes(value))
			return undefined;
		const now = clock.wall();
		const s = d.schedule;
		if (s && ((s.start !== undefined && now < s.start) || (s.end !== undefined && now >= s.end)))
			return undefined;
		const entry = { name, variant: value, revision: d.revision, week: week_of(now) };
		return { cookies: { [c.cookie]: encode([entry], c.secrets[0]!) } };
	}

	/** "`og-a` is written once, at the answer, from what the answer read: an assignment is recorded,
	 *  a visitor kept out is not." */
	#persist(request: Request): readonly PersistLine[] {
		const app = this.#app;
		if (!app) return [];
		const o = app.requestOrigin(request);
		const s = this.#sessions.get(o.root);
		if (!s && o.kind === 'self') this.#answered.add(o.root);
		if (!s || s.kind !== 'self') return [];
		if (s.life.$kind === 'open') s.life.$go('answered');
		const reads = app.reads(request);
		const shared = reads.perVisitor === null;
		const lines: PersistLine[] = [];
		const jar = s.jar();
		const week = s.week();
		const decided_rev = new Map<string, number>();
		for (const [vary] of reads.varies) {
			if (!vary.startsWith(this.prefix) || vary.endsWith('~v')) continue;
			const name = vary.slice(this.prefix.length);
			const d = s.peek(name);
			const decl = s.decls.get(name);
			if (!d || !decl) continue;
			decided_rev.set(name, d.revision);
			if (!this.#records(s, d, decl, shared)) continue;
			for (const a of this.adapters) {
				const rec = (a as { record?: { run(d: Decision, io: RecordIO): void } }).record;
				if (rec) rec.run(d, this.#record_io(s, a, lines));
			}
			jar?.set(name, d.variant, d.revision, week);
		}
		const line = jar?.line(s.now, decided_rev, this.dev, (bytes, entries) =>
			this.metric({ kind: 'cookie', bytes, entries })
		);
		if (line) lines.push(line);
		if (this.overrides) {
			const f = forcing_line(this.overrides, s.forcing(), this.dev);
			if (f) lines.push(f);
		}
		return lines;
	}

	/** "An answer that read flags says what it was rendered with: the `header` option lists each
	 *  member read as `name=variant` (§15.2); a `Server-Timing` entry gives the chain's decision
	 *  time, with each decision in dev, and in production only with `header` set (§17.1)." */
	#headers(
		request: Request,
		varies: ReadonlyMap<string, string | null>
	): Record<string, string> | undefined {
		const app = this.#app;
		if ((this.header === null && !this.dev) || !app) return undefined;
		const s = this.#sessions.get(app.requestOrigin(request).root);
		const listed: string[] = [];
		const desc: string[] = [];
		for (const [vary, value] of varies) {
			const name = this.#flag_name_of(vary);
			if (name === undefined || name.endsWith('~v')) continue;
			const d = s?.peek(name);
			const variant = value ?? d?.variant;
			if (variant === undefined) continue;
			listed.push(`${name}=${variant}`);
			desc.push(d ? `${name}=${variant} by ${d.by}` : `${name}=${variant}`);
		}
		if (listed.length === 0) return undefined;
		const out: Record<string, string> = {};
		if (this.header !== null) out[this.header] = listed.join(', ');
		const dur = `flags;dur=${Math.round((s?.ms ?? 0) * 10) / 10}`;
		out['server-timing'] = this.dev ? `${dur};desc="${desc.join(', ')}"` : dur;
		return out;
	}

	#record_io(s: Session, a: Adapter, lines: PersistLine[]): RecordIO {
		const owned = a.cookies ?? [];
		return {
			event: s.event,
			cookie: (name) => s.io(s.scope.signal).cookie(name),
			setCookie: (name, value, opts) => {
				const ok = owned.some((c) =>
					c.endsWith('*') ? name.startsWith(c.slice(0, -1)) : c === name
				);
				if (!ok) {
					said('flags_record_cookie_unowned', { adapter: a.name, cookie: name });
					return;
				}
				lines.push({
					name,
					value,
					maxAge: opts.maxAge,
					httpOnly: opts.httpOnly ?? true,
					sameSite: opts.sameSite ?? 'lax',
					path: opts.path ?? '/',
					why: `flags: ${a.name}`
				});
			}
		};
	}

	/** "A view sends one exposure per member it read, once its request ends, with the variant the
	 *  read answered." */
	#viewed(view: View, varies: ReadonlyMap<string, string | null>): void {
		try {
			this.#exposures(view, varies);
		} catch (e) {
			this.health.once('viewed', () => warn('flags_exposure_failed', { adapter: '(viewed)' }, e));
		}
	}

	#exposures(view: View, varies: ReadonlyMap<string, string | null>): void {
		const app = this.#app;
		if (!app) return;
		const s = this.#sessions.get(app.requestOrigin(view.request).root);
		if (!s || s.kind === 'stranger') return;
		for (const [vary] of varies) {
			if (!vary.startsWith(this.prefix) || vary.endsWith('~v')) continue;
			const name = vary.slice(this.prefix.length);
			const d = s.peek(name);
			if (!d) continue;
			if (s.kind === 'forward' && d.by === 'carried') continue;
			const identity = s.identity();
			const e: ExposureEvent = {
				kind: 'exposure',
				id: fnv1a64_36(`${s.chain}\0${this.id}\0${name}`),
				instance: this.id,
				identity: {
					...(identity.sub ? { sub: identity.sub } : {}),
					...(identity.vid ? { vid: identity.vid } : {})
				},
				at: view.at,
				flag: name,
				variant: d.variant,
				by: d.by,
				...(d.adapter ? { adapter: d.adapter } : {}),
				...(d.reason ? { reason: d.reason } : {}),
				...(d.vendorId ? { vendorId: d.vendorId } : {}),
				...(d.queryMeta ? { queryMeta: d.queryMeta } : {}),
				...(d.answerMeta ? { answerMeta: d.answerMeta } : {}),
				revision: d.revision,
				view: strip_view(view)
			};
			this.#count(e);
			this.events_hook?.(e);
			for (const sink of this.sinks) sink.put(e);
		}
	}

	/** The sample-ratio check (§7.6): "a counter per variant of exposures whose decision was an
	 *  assignment", the split's (`weights`, `rollout`) or a stored entry's, against the declared
	 *  split. */
	#count(e: ExposureEvent): void {
		if (e.by !== 'weights' && e.by !== 'rollout' && e.by !== 'stored') return;
		const decl = this.decls.get(e.flag);
		const weights = decl && weights_of(decl).weights;
		if (!decl || !weights) return;
		const opt = this.options.checks?.sampleRatio;
		if (opt === false || (opt === undefined && this.dev)) return;
		const min = (opt && opt.min) ?? DEFAULT_SAMPLE.min;
		const p = (opt && opt.p) ?? DEFAULT_SAMPLE.p;
		const key = `${e.flag}~${e.revision}~${weights.join('/')}`;
		let w = this.#ratio.get(key);
		if (!w) {
			for (const k of this.#ratio.keys()) if (k.startsWith(`${e.flag}~`)) this.#ratio.delete(k);
			w = { counts: new Map(), next: min, weights, variants: decl.variants };
			this.#ratio.set(key, w);
		}
		w.counts.set(e.variant, (w.counts.get(e.variant) ?? 0) + 1);
		let total = 0;
		for (const n of w.counts.values()) total += n;
		if (total < w.next) return;
		w.next *= 2;
		const counts = Object.fromEntries(w.variants.map((v) => [v, w!.counts.get(v) ?? 0]));
		this.metric({ kind: 'exposures', flag: e.flag, revision: e.revision, counts });
		const pv = sample_ratio_p(
			w.variants.map((v) => w!.counts.get(v) ?? 0),
			w.weights
		);
		if (pv < p)
			this.health.once(`ratio:${e.flag}:${e.revision}`, () =>
				warn('flags_sample_ratio', {
					flag: e.flag,
					revision: e.revision,
					counts: JSON.stringify(counts),
					expected: w!.variants
						.map((v, i) => `${v} ${(w!.weights[i]! / 100).toFixed(2)}%`)
						.join(', ')
				})
			);
	}

	/** The handle that lists this instance is first used. Its adapters' work (`open`, `changes`)
	 *  lives as long as that handle (`owner`); the instance itself, its members load and its sinks,
	 *  as long as its defining module's run: a dev reload of the hooks makes the handle again and
	 *  wires the same instance again. */
	#wire(app: ServerApp<unknown>, owner: Scope): void {
		this.#app = app;
		this.#wiring?.close();
		const wiring = owner.child();
		this.#wiring = wiring;
		for (const a of this.adapters) {
			if (a.open) a.open(wiring.child());
			const ch = (a as { changes?: { watch(owner: Scope): AsyncIterable<readonly string[]> } })
				.changes;
			if (ch) this.#watch(a, ch, wiring);
		}
	}

	#watch(
		a: Adapter,
		ch: { watch(owner: Scope): AsyncIterable<readonly string[]> },
		wiring: Scope
	): void {
		const run = async (): Promise<void> => {
			for (let attempt = 0; !wiring.closed; attempt++) {
				const child = wiring.child();
				try {
					for await (const names of ch.watch(child)) {
						if (wiring.closed) break;
						await this.#changed(names);
						this.health.ok(`${a.name}:changes`);
						attempt = 0;
					}
					child.close();
					return;
				} catch (e) {
					child.close();
					this.health.once(`${a.name}:changes`, () =>
						warn('flags_adapter_failed', { adapter: a.name }, e)
					);
					const wait =
						(policy.standard.backoff as readonly number[])[
							Math.min(attempt, (policy.standard.backoff as readonly number[]).length - 1)
						] ?? 1000;
					$await(wiring.task(() => new Promise<void>((resolve) => wiring.timeout(resolve, wait))));
				}
			}
		};
		// oxlint-disable-next-line ogygia/no-silent-failures -- run says each failure (flags_adapter_failed) and listens again; STALE is its handle or the instance going
		void wiring.task(run);
	}

	/** An adapter's `changes` named these flags: core evicts every leaf tagged with their varies in
	 *  every store and purges every edge copy of them (§2.5 line 5). */
	async #changed(names: readonly string[]): Promise<void> {
		const complete = (await this.members()).state === 'complete';
		const varies: string[] = [];
		for (const name of names) {
			const plan = CHANGED.decide({ known: this.decls.has(name), wired: this.#app !== null });
			if (plan.code && this.dev && complete)
				warn('flags_change_unknown', { adapter: '(changes)', name });
			if (plan.evict) varies.push(`${this.prefix}${name}`, `${this.prefix}${name}~v`);
		}
		if (varies.length && this.#app) await this.#app.varyChanged(this.owner, varies);
	}

	async explain(
		event: { request: Request },
		members: Readonly<Record<string, object | undefined>>
	): Promise<Record<string, Explained | undefined> | null> {
		if (!this.#allowed(event)) return null;
		const out: Record<string, Explained | undefined> = {};
		await Promise.all(
			Object.entries(members).map(async ([k, m]) => {
				if (!m) return;
				const e = entry_of(m);
				const s = e.inst.session_of(event);
				if (!s) return;
				const r = await s.explained(e.decl);
				out[k] = Object.freeze({ ...r.decision, trail: r.trail });
			})
		);
		return out;
	}

	#allowed(event: { request: Request }): boolean {
		if (isDevServer()) return true;
		const c = this.overrides;
		if (!c) return false;
		const s = this.session_of(event);
		return s ? c.allow(s.event) : false;
	}

	async track(
		event: { request: Request },
		name: string,
		opts: {
			value?: number;
			props?: Record<string, string | number | boolean>;
			assignments?: readonly object[] | 'active';
		} = {}
	): Promise<void> {
		try {
			this.tracked.add(name);
			const s = this.session_of(event);
			const assignments: Record<string, string> = {};
			if (s) {
				if (opts.assignments === 'active') {
					for (const [n, e] of s.jar()?.entries() ?? []) assignments[n] = e.variant;
					await this.members();
					const key = s.identity().key.browser;
					for (const d of this.decls.values()) {
						if (!d.pure || !d.sticky || !d.program) continue;
						const r = decide_program(d.program, key, s.now);
						if (r.by === 'weights' || r.by === 'rollout') assignments[d.name] = r.variant;
					}
				} else
					for (const m of opts.assignments ?? []) {
						const e = entry_of(m);
						const d = await this.#app!.unobserved(() => s.decide(e.decl));
						assignments[e.decl.name] = d.variant;
					}
			}
			const identity = s?.identity();
			const ev: TrackEvent = {
				kind: 'track',
				id: b64url(random.bytes(16)),
				instance: this.id,
				identity: {
					...(identity?.sub ? { sub: identity.sub } : {}),
					...(identity?.vid ? { vid: identity.vid } : {})
				},
				at: s?.now ?? clock.wall(),
				name,
				...(opts.value !== undefined ? { value: opts.value } : {}),
				...(opts.props ? { props: opts.props } : {}),
				assignments,
				path: s?.event.url.pathname ?? new URL(event.request.url).pathname,
				...(event.request.headers.get('x-ogygia-view')
					? { viewId: event.request.headers.get('x-ogygia-view')! }
					: {})
			};
			this.events_hook?.(ev);
			for (const sink of this.sinks) sink.put(ev);
		} catch (e) {
			this.health.once('track', () => warn('flags_exposure_failed', { adapter: '(track)' }, e));
		}
	}

	async qa_link(event: { request: Request }, opts: QaLinkOptions<string>): Promise<URL | null> {
		const c = this.overrides;
		if (!c) return null;
		const s = this.session_of(event);
		const ev = s?.event ?? (event as RequestEvent);
		if (!c.allow(ev)) return null;
		const set = new Map<string, string>();
		for (const f of opts.set ?? []) set.set(f.name, f.variant);
		const value = qa_value(c, set, opts.as, s?.now ?? clock.wall(), ttl_ms(opts.ttl));
		if (value === null) return null;
		const url = new URL(opts.path ?? ev.url.pathname, ev.url);
		url.searchParams.set('og-qa', value);
		return url;
	}

	/** The complete catalog. "`catalog()` awaited inside a declaring module's own evaluation throws
	 *  `flags_catalog_in_declaration`." "`catalog()` never hangs: a load that cannot finish settles
	 *  at its bound and names the modules still evaluating." */
	async catalog(): Promise<readonly FlagInfo[]> {
		const m = await this.members();
		if (m.state === 'incomplete' && m.pending.length)
			fail('flags_catalog_in_declaration', { modules: m.pending.join(', ') });
		return [...this.decls.values()].map(info_of);
	}

	edge_manifest(): EdgeManifest {
		const flags: Record<string, EdgeManifest['flags'][string]> = {};
		for (const d of this.decls.values())
			flags[d.name] = d.pure && d.program ? d.program : { pure: false, why: d.why ?? 'impure' };
		return { v: 1, instance: this.id, flags };
	}

	/** The `Flags` value apps hold. */
	public_flags(): Flags<Record<string, unknown>, string> {
		const handle: VaryOwnerHandle = ownerHandle(this.owner);
		const declarer = make_declarer(this, '');
		const f = {
			[INSTANCE]: this,
			id: this.id,
			owner: handle,
			...declarer,
			layer: (name: string, spec?: object) => make_layer(this, '', name, spec as never),
			namespace: (ns: string) => {
				if (!NS_RE.test(ns)) fail('flags_name_invalid', { what: 'namespace', value: ns });
				const pre = `${ns}/`;
				return {
					...make_declarer(this, pre),
					layer: (name: string, spec?: object) => make_layer(this, pre, name, spec as never)
				};
			},
			read: async (event: { request: Request }, members: Record<string, object | undefined>) => {
				const ds = await this.read_decisions(event, members, 'value');
				const out: Record<string, unknown> = {};
				for (const [k, m] of Object.entries(members))
					out[k] = m === undefined ? undefined : project(m, ds[k]!);
				return Object.freeze(out);
			},
			decisions: async (event: { request: Request }, members: Record<string, object | undefined>) =>
				Object.freeze(await this.read_decisions(event, members, 'decision')),
			explain: (event: { request: Request }, members: Record<string, object | undefined>) =>
				this.explain(event, members),
			track: (event: { request: Request }, name: string, opts?: object) =>
				this.track(event, name, opts as never),
			qaLink: (event: { request: Request }, opts: QaLinkOptions<string>) =>
				this.qa_link(event, opts),
			catalog: () => this.catalog(),
			edgeManifest: () => this.edge_manifest()
		};
		return f as unknown as Flags<Record<string, unknown>, string>;
	}
}

function strip_view(view: View): Omit<View, 'request'> {
	const { request: _r, ...rest } = view;
	return Object.freeze(rest);
}

function changed_by_adapter(by: Decision['by']): boolean {
	return by === 'adapter' || by === 'stored' || by === 'carried' || by === 'override';
}

function keep_of(sticky: boolean, pure: boolean): Keep {
	if (!sticky) return 'none';
	return pure ? 'hash' : 'record';
}

function floor_decision(d: Decl): Decision {
	const f = floor(d, { key: '', now: clock.wall() }, null);
	return Object.freeze({
		name: d.name,
		variant: f.variant,
		value: d.fallback,
		by: f.by,
		revision: d.revision,
		sticky: d.sticky,
		keep: d.keep,
		recomputable: false,
		ms: 0
	});
}

/** The 64-bit hash of `value`'s exact text (§5.2); undefined when it has none, so the page that
 *  shows it is per visitor. */
export function payload_hash(value: string | number | boolean | null | undefined): string;
export function payload_hash(value: unknown): string | undefined;
export function payload_hash(value: unknown): string | undefined {
	const text = exact_text(value);
	return text === undefined ? undefined : fnv1a64_36(text);
}

function entry_of(m: object): {
	inst: FlagsInstance;
	decl: Decl;
	as: 'flag' | 'withValue' | 'assignment' | 'pick';
	map?: Record<string, unknown>;
} {
	const e = DECLS.get(m);
	if (!e) throw new TypeError('flags: not a member of a flags instance');
	return e;
}

/** The declaration behind a member (tests, the testing entry). */
export function decl_of(m: object): Decl {
	return entry_of(m).decl;
}

/** The instance behind a member or a `Flags` value. */
export function instance_of(x: object): FlagsInstance {
	const own = (x as { [INSTANCE]?: FlagsInstance })[INSTANCE];
	return own ?? entry_of(x).inst;
}

function project(m: object, d: Decision): unknown {
	const e = entry_of(m);
	if (e.as === 'withValue') return Object.freeze({ variant: d.variant, value: d.value });
	if (e.as === 'pick') return e.map![d.variant];
	if (e.as === 'flag' && is_bool(e.decl.variants)) return d.variant === 'on';
	return d.variant;
}

function is_bool(v: readonly string[]): boolean {
	return v.length === 2 && v.includes('off') && v.includes('on');
}

function info_of(d: Decl): FlagInfo {
	return Object.freeze({
		name: d.name,
		vary: `flag@${d.instance}:${d.name}`,
		kind: d.kind,
		variants: d.variants,
		revision: d.revision,
		sticky: d.sticky,
		keep: d.keep,
		identity: d.identity,
		...(d.layer
			? { layer: { name: d.layer.decl.name, lanes: [d.layer.from, d.layer.to] as const } }
			: {}),
		...(d.schedule ? { schedule: d.schedule } : {}),
		...(d.traffic !== undefined ? { traffic: d.traffic } : {}),
		...weights_of(d),
		...holdouts_info(d),
		...(d.metrics ? { metrics: d.metrics } : {}),
		...(d.guardrails ? { guardrails: d.guardrails } : {}),
		pure: d.pure,
		...(d.description ? { description: d.description } : {}),
		...(d.owner ? { owner: d.owner } : {})
	});
}

function weights_of(d: Decl): { weights?: readonly number[] } {
	if (d.shape.t === 'weights') return { weights: Object.freeze([...d.shape.w]) };
	if (d.shape.t === 'rollout') return { weights: Object.freeze([10_000 - d.shape.at, d.shape.at]) };
	return {};
}

function holdouts_info(d: Decl): { holdouts?: FlagInfo['holdouts'] } {
	const out: { of: string; pct: number; revision: number }[] = [];
	if (d.holdout) out.push({ of: d.instance, ...d.holdout });
	const l = d.layer?.decl.holdout;
	if (l) out.push({ of: d.layer!.decl.name, ...l });
	return out.length ? { holdouts: Object.freeze(out.map((h) => Object.freeze(h))) } : {};
}

function member(inst: FlagsInstance, d: Decl): object {
	const vary = `${inst.prefix}${d.name}`;
	const m: Record<PropertyKey, unknown> = {
		[MEMBER]: 'flag',
		instance: inst.id,
		name: d.name,
		vary,
		kind: d.kind,
		variants: d.variants,
		sticky: d.sticky,
		keep: d.keep,
		identity: d.identity,
		[READ]: (event: { request: Request }) => read_one(inst, event, m),
		pick: (map: Record<string, unknown>) => {
			const p = {
				[MEMBER]: 'pick',
				instance: inst.id,
				flag: m,
				[READ]: (event: { request: Request }) => read_one(inst, event, p)
			};
			DECLS.set(p, { inst, decl: d, as: 'pick', map });
			return Object.freeze(p);
		},
		force: (variant: string) => Object.freeze({ [FORCED]: inst.id, name: d.name, variant })
	};
	if (d.kind === 'experiment') m.metrics = d.metrics ?? [];
	if (d.value) {
		const w = {
			[MEMBER]: 'withValue',
			instance: inst.id,
			vary: `${vary}~v`,
			flag: m,
			[READ]: (event: { request: Request }) => read_one(inst, event, w)
		};
		DECLS.set(w, { inst, decl: d, as: 'withValue' });
		m.withValue = Object.freeze(w);
	}
	DECLS.set(m, { inst, decl: d, as: 'flag' });
	return Object.freeze(m);
}

async function read_one(
	inst: FlagsInstance,
	event: { request: Request },
	m: object
): Promise<unknown> {
	const ds = await inst.read_decisions(event, { m }, 'value');
	return project(m, ds.m!);
}

type FlagOpts = {
	identity?: BucketBy;
	revision?: number;
	sticky?: boolean;
	schedule?: { start?: string | number; end?: string | number };
	description?: string;
	owner?: string;
	value?: Decl['value'];
	fallback?: unknown;
	rule?: Decl['rule'];
	lanes?: readonly [number, number];
};

function check_name(name: string): void {
	if (typeof name !== 'string' || !NAME_RE.test(name))
		fail('flags_name_invalid', { what: 'name', value: String(name) });
}

function check_variants(variants: readonly string[]): void {
	for (const v of variants)
		if (!VARIANT_RE.test(v)) fail('flags_name_invalid', { what: 'variant', value: v });
}

function schedule_of(name: string, s: FlagOpts['schedule']): Decl['schedule'] {
	if (!s) return undefined;
	const start = time_of(s.start);
	const end = time_of(s.end);
	if (start === null || end === null) fail('flags_schedule_invalid', { name });
	if (start !== undefined && end !== undefined && start >= end)
		fail('flags_schedule_invalid', { name });
	return { ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}) };
}

function check_pct(what: string, n: number | undefined): void {
	if (n === undefined) return;
	if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 100)
		fail('flags_name_invalid', { what, value: String(n) });
}

function holdout_of(
	spec: { pct: number; revision?: number } | undefined
): { pct: number; revision: number } | undefined {
	if (!spec) return undefined;
	check_pct('holdout', spec.pct);
	return { pct: spec.pct, revision: spec.revision ?? 0 };
}

interface LayerIn {
	readonly decl: LayerDecl;
	readonly lanes: readonly [number, number];
}

function layer_of(l: LayerIn | undefined, name: string, identity: BucketBy): Decl['layer'] {
	if (!l) return undefined;
	const [from, to] = l.lanes;
	const lanes = l.decl.lanes;
	if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > lanes || from >= to)
		fail('flags_lanes_invalid', { name, lanes: `[${from}, ${to})`, of: lanes });
	if (identity !== l.decl.identity) fail('flags_identity_mixed', { layer: l.decl.name, name });
	return { decl: l.decl, from, to };
}

function make_flag(
	inst: FlagsInstance,
	pre: string,
	rawname: string,
	shape: unknown,
	opts: FlagOpts = {},
	layer?: LayerDecl
): object {
	const name = `${pre}${rawname}`;
	check_name(name);
	let s: Shape;
	let variants: readonly string[];
	let kind: Decl['kind'] = 'boolean';
	let sticky_default = false;
	let held_scope = false;
	if (shape === undefined) {
		s = { t: 'none' };
		variants = ['off', 'on'];
	} else if (typeof shape === 'number') {
		check_pct('rollout', shape);
		s = { t: 'rollout', at: Math.round(shape * 100) };
		variants = ['off', 'on'];
		held_scope = true;
	} else if (typeof shape === 'function') {
		s = { t: 'target', fn: shape as never };
		variants = ['off', 'on'];
	} else {
		const w = shape as Record<string, number>;
		variants = Object.keys(w);
		if (variants.length === 0) fail('flags_name_invalid', { what: 'weights', value: '{}' });
		check_variants(variants);
		const h = hundredths(variants.map((v) => w[v]!));
		if (!h) fail('flags_name_invalid', { what: 'weights', value: JSON.stringify(w) });
		s = { t: 'weights', w: h };
		kind = 'variant';
		sticky_default = true;
		held_scope = true;
	}
	const identity = opts.identity ?? layer?.identity ?? 'browser';
	const d: Decl = {
		instance: inst.id,
		name,
		kind,
		variants,
		shape: s,
		...(opts.rule ? { rule: opts.rule } : {}),
		...(opts.schedule ? { schedule: schedule_of(name, opts.schedule) } : {}),
		revision: opts.revision ?? 0,
		sticky: opts.sticky ?? sticky_default,
		identity,
		held_scope,
		...(layer ? { layer: layer_of({ decl: layer, lanes: opts.lanes! }, name, identity) } : {}),
		...(opts.value ? { value: opts.value } : {}),
		...('fallback' in opts ? { fallback: opts.fallback } : {}),
		...(opts.description ? { description: opts.description } : {}),
		...(opts.owner ? { owner: opts.owner } : {}),
		...(held_scope && inst.options.holdout ? { holdout: holdout_of(inst.options.holdout) } : {}),
		pure: false,
		keep: 'none'
	};
	inst.declare(d);
	return member(inst, d);
}

type ExperimentIn = {
	variants: Record<string, number>;
	traffic?: number;
	eligible?: Decl['eligible'];
	schedule?: FlagOpts['schedule'];
	revision?: number;
	metrics?: readonly string[];
	guardrails?: readonly string[];
	identity?: BucketBy;
	holdout?: boolean;
	value?: Decl['value'];
	fallback?: unknown;
	description?: string;
	owner?: string;
	lanes?: readonly [number, number];
};

function make_experiment(
	inst: FlagsInstance,
	pre: string,
	rawname: string,
	spec: ExperimentIn,
	layer?: LayerDecl
): object {
	const name = `${pre}${rawname}`;
	check_name(name);
	const variants = Object.keys(spec?.variants ?? {});
	if (variants.length === 0) fail('flags_name_invalid', { what: 'variants', value: '{}' });
	check_variants(variants);
	const w = hundredths(variants.map((v) => spec.variants[v]!));
	if (!w) fail('flags_name_invalid', { what: 'weights', value: JSON.stringify(spec.variants) });
	check_pct('traffic', spec.traffic);
	const identity = spec.identity ?? layer?.identity ?? 'browser';
	const held_scope = spec.holdout !== false;
	const d: Decl = {
		instance: inst.id,
		name,
		kind: 'experiment',
		variants,
		shape: { t: 'weights', w },
		...(spec.eligible ? { eligible: spec.eligible } : {}),
		...(spec.traffic !== undefined ? { traffic: spec.traffic } : {}),
		...(spec.schedule ? { schedule: schedule_of(name, spec.schedule) } : {}),
		revision: spec.revision ?? 0,
		sticky: true,
		identity,
		held_scope,
		...(layer ? { layer: layer_of({ decl: layer, lanes: spec.lanes! }, name, identity) } : {}),
		...(spec.metrics ? { metrics: spec.metrics } : {}),
		...(spec.guardrails ? { guardrails: spec.guardrails } : {}),
		...(spec.value ? { value: spec.value } : {}),
		...('fallback' in spec ? { fallback: spec.fallback } : {}),
		...(spec.description ? { description: spec.description } : {}),
		...(spec.owner ? { owner: spec.owner } : {}),
		...(held_scope && inst.options.holdout ? { holdout: holdout_of(inst.options.holdout) } : {}),
		pure: false,
		keep: 'none'
	};
	inst.declare(d);
	return member(inst, d);
}

type AssignIn = {
	name: string;
	variants: readonly { id: string; weight: number }[];
	rule?: Decl['rule'];
	sticky?: boolean;
	revision?: number;
	meta?: Readonly<Record<string, unknown>>;
};

function make_assignment(inst: FlagsInstance, spec: AssignIn): object {
	const name = spec?.name;
	if (typeof name !== 'string' || !ENTRY_RE.test(name))
		fail('flags_name_invalid', { what: 'assignment name', value: String(name) });
	if (inst.decls.has(name)) fail('flags_assign_conflict', { name });
	const list = spec.variants ?? [];
	if (list.length === 0) fail('flags_assign_invalid', { name, why: 'no variants' });
	const ids = list.map((v) => v.id);
	if (new Set(ids).size !== ids.length)
		fail('flags_assign_invalid', { name, why: 'duplicate ids' });
	check_variants(ids);
	const w = hundredths(list.map((v) => v.weight));
	if (!w) fail('flags_assign_invalid', { name, why: 'negative weights' });
	const sticky = spec.sticky ?? true;
	const d: Decl = {
		instance: inst.id,
		name,
		kind: 'assignment',
		variants: ids,
		shape: { t: 'weights', w },
		...(spec.rule ? { rule: spec.rule } : {}),
		revision: spec.revision ?? 0,
		sticky,
		identity: 'browser',
		held_scope: false,
		...(spec.meta ? { meta: spec.meta } : {}),
		pure: false,
		why: 'assignment',
		keep: sticky ? 'record' : 'none'
	};
	const m = {
		[MEMBER]: 'assignment',
		instance: inst.id,
		name,
		vary: `${inst.prefix}${name}`,
		variants: ids,
		sticky,
		keep: d.keep,
		[READ]: (event: { request: Request }) => read_one(inst, event, m)
	};
	DECLS.set(m, { inst, decl: d, as: 'assignment' });
	return Object.freeze(m);
}

function make_declarer(inst: FlagsInstance, pre: string) {
	return {
		flag: (name: string, shape?: unknown, opts?: FlagOpts) =>
			make_flag(inst, pre, name, shape, opts),
		experiment: (name: string, spec: ExperimentIn) => make_experiment(inst, pre, name, spec),
		assignment: (spec: AssignIn) => make_assignment(inst, spec)
	};
}

function make_layer(
	inst: FlagsInstance,
	pre: string,
	rawname: string,
	spec: {
		lanes?: number;
		revision?: number;
		holdout?: { pct: number; revision?: number };
		identity?: BucketBy;
	} = {}
): object {
	const name = `${pre}${rawname}`;
	check_name(name);
	const lanes = spec.lanes ?? 100;
	if (!Number.isInteger(lanes) || lanes < 1)
		fail('flags_lanes_invalid', { name, lanes: String(lanes), of: lanes });
	const had = inst.layers.get(name);
	if (had && !inst.dev)
		fail('flags_layer_overlap', { layer: name, name, with: 'a layer of the same name' });
	const holdout = holdout_of(spec.holdout);
	const decl: LayerDecl = {
		name,
		lanes,
		revision: spec.revision ?? 0,
		identity: spec.identity ?? 'browser',
		...(holdout ? { holdout } : {}),
		ranges: had?.ranges ?? []
	};
	inst.layers.set(name, decl);
	return Object.freeze({
		name,
		lanes,
		identity: decl.identity,
		experiment: (n: string, s: ExperimentIn) => {
			if (!s?.lanes) fail('flags_lanes_invalid', { name: `${pre}${n}`, lanes: 'none', of: lanes });
			return make_experiment(inst, pre, n, s, decl);
		},
		flag: (n: string, weights: Record<string, number>, opts: FlagOpts) => {
			if (!opts?.lanes)
				fail('flags_lanes_invalid', { name: `${pre}${n}`, lanes: 'none', of: lanes });
			return make_flag(inst, pre, n, weights, { sticky: true, ...opts }, decl);
		},
		free: () => {
			const taken = [...decl.ranges].sort((a, b) => a.from - b.from);
			const out: (readonly [number, number])[] = [];
			let at = 0;
			for (const r of taken) {
				if (r.from > at) out.push([at, r.from] as const);
				at = Math.max(at, r.to);
			}
			if (at < lanes) out.push([at, lanes] as const);
			return out;
		}
	});
}

/** The p-value of a chi-square test of `counts` against `weights` (hundredths). */
export function sample_ratio_p(counts: readonly number[], weights: readonly number[]): number {
	const total = counts.reduce((a, b) => a + b, 0);
	let x = 0;
	let df = -1;
	counts.forEach((n, i) => {
		const e = (total * weights[i]!) / 10000;
		if (e <= 0) return;
		x += ((n - e) * (n - e)) / e;
		df++;
	});
	if (df < 1) return 1;
	return gamma_q(df / 2, x / 2);
}

/** The regularized upper incomplete gamma function Q(a, x). */
export function gamma_q(a: number, x: number): number {
	if (x <= 0) return 1;
	const lg = log_gamma(a);
	if (x < a + 1) {
		let sum = 1 / a;
		let term = sum;
		for (let n = 1; n < 500; n++) {
			term *= x / (a + n);
			sum += term;
			if (Math.abs(term) < Math.abs(sum) * 1e-14) break;
		}
		return 1 - sum * Math.exp(-x + a * Math.log(x) - lg);
	}
	let b = x + 1 - a;
	let c = 1 / 1e-300;
	let d = 1 / b;
	let h = d;
	for (let i = 1; i < 500; i++) {
		const an = -i * (i - a);
		b += 2;
		d = an * d + b;
		if (Math.abs(d) < 1e-300) d = 1e-300;
		c = b + an / c;
		if (Math.abs(c) < 1e-300) c = 1e-300;
		d = 1 / d;
		const del = d * c;
		h *= del;
		if (Math.abs(del - 1) < 1e-14) break;
	}
	return Math.exp(-x + a * Math.log(x) - lg) * h;
}

function log_gamma(z: number): number {
	const g = [
		676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
		12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
	];
	if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - log_gamma(1 - z);
	z -= 1;
	let x = 0.99999999999980993;
	for (let i = 0; i < g.length; i++) x += g[i]! / (z + i + 1);
	const t = z + g.length - 0.5;
	return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}

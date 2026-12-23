/**
 * One chain's session (§5.1, §18): its scope, its memo, its identity and traits, its batches per
 * adapter, its budget, its `og-a` jar and its QA forcing. Made at the chain's first read or
 * `recompute`, owned by core's request scope for the chain's root.
 *
 * @internal
 *
 * @packageDocumentation
 */
import type { RequestEvent } from '@sveltejs/kit';
import { clock, flights, say, STALE, type Run, type Say, type Scope } from '@ogygia/machine';
import { warn } from './messages.ts';
import { floor, is_held, query_of, type Decl } from './model.ts';
import type { MembersLoad } from './instance.ts';
import type { Forcing } from './overrides.ts';
import { forcing_of, NO_FORCING, type OverridesConfig } from './overrides.ts';
import { Jar, week_of, BUILTIN, type StoredConfig } from './stored.ts';
import { ANSWER, RECOMPUTE } from './tables.ts';
import type { ServerApp } from '@ogygia/core/plugin';
import type {
	Adapter,
	AdapterIO,
	Answer,
	Answers,
	DecidedBy,
	Decision,
	EvalContext,
	FlagMetric,
	Identity,
	LocalDecide,
	Needs,
	Query,
	RemoteDecide,
	StandardSchemaV1,
	Step,
	TraitSchemas
} from './types.ts';
import { cookie_of, is_dev, said, said_warning } from './util.ts';

/** What a built-in adapter reads its chain by: the session behind an `io`. */
export const SESSION: unique symbol = Symbol.for('ogygia.flags.session');

/** The decisions one chain keeps (§18): past it the oldest is decided again. */
export const MEMO_MAX = 4096;
/** Default `budget` (§4.1). */
export const BUDGET_MS = 400;
const DECIDE_TIMEOUT_MS = 200;
const EPOCH = 0;
const LAST_MS_OF_9999 = 253_402_300_799_999;
const CLOCK_PROBES: readonly number[] = [EPOCH, LAST_MS_OF_9999];
const CONTEXT_TIMEOUT_MS = 150;
const BATCH_MAX = 100;

/** What the instance gives each of its sessions. */
export interface Inst {
	readonly id: string;
	readonly prefix: string;
	readonly app: ServerApp<unknown>;
	readonly adapters: readonly Adapter[];
	readonly overrides: OverridesConfig | undefined;
	readonly stored: StoredConfig | undefined;
	readonly traits: TraitSchemas;
	readonly budget: number;
	readonly dev: boolean;
	/** Per adapter and code: a streak said once (§5.7). */
	readonly health: Say;
	metric(m: FlagMetric): void;
	/** The declaration of a name (declared members only). */
	declared(name: string): Decl | undefined;
	/** The members load (§4.3 item 4). */
	members(): Promise<MembersLoad>;
}

/** What a test puts in place of the chain's inputs (`testRequest`, §20). */
export interface TestInputs {
	readonly now?: number;
	readonly answers?: Readonly<Record<string, Answers>>;
	readonly traits?: Readonly<Record<string, unknown>>;
	readonly trails?: boolean;
	/** As if opened through a QA link (§16). */
	readonly forcing?: Forcing;
}
/** Set by `@ogygia/flags/testing` for a test request's root. */
export const TEST_INPUTS: WeakMap<Request, TestInputs> = new WeakMap();

const LIFE_STEPS = { open: ['answered', 'ended'], answered: ['ended'], ended: [] } as const;
type LIFE_STATES = { open: {}; answered: {}; ended: {} };
/** flags session. */
export type LifeRun = Run<LIFE_STATES, typeof LIFE_STEPS>;

const LIFE = $machine<LIFE_STATES>()({
	name: 'flags session',
	initial: 'open',
	steps: LIFE_STEPS
});

const BUDGET_STEPS = {
	unset: ['running'],
	running: ['spent', 'cleared'],
	spent: [],
	cleared: []
} as const;
type BUDGET_STATES = { unset: {}; running: {}; spent: {}; cleared: {} };
/** flags budget. */
export type BudgetRun = Run<BUDGET_STATES, typeof BUDGET_STEPS>;

const BUDGET = $machine<BUDGET_STATES>()({
	name: 'flags budget',
	initial: 'unset',
	steps: BUDGET_STEPS
});

const BATCH_STEPS = { collecting: ['asking'], asking: ['answered'], answered: [] } as const;
type BATCH_STATES = { collecting: {}; asking: {}; answered: {} };
/** One batch of one non-local adapter (§5.5): collecting in a tick, then asking once.
 *  "Reads in one tick share one call per adapter." "A query that arrives while a call is out goes
 *  into the next call, never lost." */
export type BatchRun = Run<BATCH_STATES, typeof BATCH_STEPS>;

const BATCH = $machine<BATCH_STATES>()({
	name: 'flags batch',
	initial: 'collecting',
	steps: BATCH_STEPS
});

type Outcome = Extract<Step, { adapter: string }>['outcome'];
/** What one adapter call answered a query: `read` names the request read a `request: false`
 *  adapter made in it, or is null. */
type Called = { answer: Answer | undefined; outcome: Outcome; ms: number; read: string | null };

/** A query waiting in a batch, and how it settles. */
export type Asked = {
	readonly q: Query;
	settle: (r: Called) => void;
};

/** A `request: false` adapter's view of a call: its context and `io`, each read of the request
 *  noted in `read` (the first one named) and refused by `flags_adapter_read_request`. */
type Guarded = { readonly ctx: EvalContext<never>; readonly io: AdapterIO; read: string | null };

/** One batch: its machine and the queries it carries. */
export interface Batch {
	readonly run: BatchRun;
	readonly asks: Asked[];
}

function make_batch(): BatchRun {
	return $machine.$run(BATCH);
}

type Ask = { readonly name: string; readonly decl: Decl };

const MEMO_FULL = say({ max: 1 });

/** One chain's session. */
export class Session {
	readonly inst: Inst;
	readonly root: Request;
	readonly kind: 'self' | 'forward' | 'stranger';
	readonly chain: string;
	readonly event: RequestEvent;
	/** One clock per chain, read once (§7.4). */
	readonly now: number;
	readonly scope: Scope;
	readonly life: LifeRun;
	readonly budget: BudgetRun;
	readonly keep_trails: boolean;
	readonly test: TestInputs | undefined;
	readonly trails: Map<string, Step[]> = new Map();
	/** Every decision, in the order first made. */
	readonly decided: Map<string, Decision> = new Map();
	/** The declaration each name was decided with. */
	readonly decls: Map<string, Decl> = new Map();
	readonly #memo;
	readonly #traits;
	readonly #once;
	readonly #members;
	/** Per non-local adapter: the batch collecting now, and the one whose call is out. */
	readonly lanes: Map<Adapter, { open: Batch | null; asking: Batch | null }> = new Map();
	#identity: Identity | undefined;
	#jar: Jar | undefined;
	#forcing: Forcing | undefined;
	#first_at = -1;
	#last_at = -1;
	/** A store walk asked this chain for a decision (`recompute`, §17.3 `lookup`). */
	#walked = false;

	constructor(
		inst: Inst,
		root: Request,
		kind: 'self' | 'forward' | 'stranger',
		chain: string,
		event: RequestEvent
	) {
		this.inst = inst;
		this.root = root;
		this.kind = kind;
		this.chain = chain;
		this.event = event;
		this.test = TEST_INPUTS.get(root);
		this.now = this.test?.now ?? clock.wall();
		this.keep_trails = inst.dev || this.test?.trails === true;
		this.scope = inst.app.requestScope(root).child();
		this.life = make_life();
		this.budget = make_budget();
		this.scope.defer(() => {
			if (this.life.$kind !== 'ended') this.life.$go('ended');
			this.budget.$move('running', 'cleared');
			this.inst.metric({
				kind: 'chain',
				decisions: this.decided.size,
				ms: this.ms,
				budgetSpent: this.budget.$kind === 'spent',
				lookup: this.#walked
			});
		});
		this.#memo = this.scope.adopt(
			flights.keyed<Ask>()({
				name: 'flags memo',
				key: ['name'],
				ignore: {
					decl: 'one declaration per name in a chain; an unequal assignment is said (§8.3)'
				},
				run: (ask) => this.#pipeline(ask.decl, this.keep_trails, true).then((r) => r.decision),
				keep: Infinity,
				max: MEMO_MAX
			})
		);
		this.#members = this.scope.adopt(
			flights({ name: 'flags session members', run: () => inst.members(), keep: Infinity })
		);
		this.#traits = this.scope.adopt(
			flights({ name: 'flags traits', run: () => this.#load_traits(), keep: Infinity })
		);
		this.#once = this.scope.adopt(
			flights.keyed<{ key: string; work: () => Promise<unknown> }>()({
				name: 'flags io.once',
				key: ['key'],
				ignore: { work: "the first caller's work answers for its key (io.once)" },
				run: (i) => i.work(),
				keep: Infinity
			})
		);
	}

	/** The decision for `d`: memoized per chain, by name. "A read never rejects" and "a wait never
	 *  hangs": an ended chain's read is decided by the floor. */
	async decide(d: Decl): Promise<Decision> {
		const had = this.decls.get(d.name);
		if (had && had !== d && d.kind === 'assignment' && !same_assignment(had, d))
			said('flags_assign_conflict', { name: d.name });
		if (this.decided.size >= MEMO_MAX && !this.decided.has(d.name))
			MEMO_FULL.once('full', () => warn('flags_memo_full'));
		if (!had) this.decls.set(d.name, d);
		const r = await this.#memo.get({ name: d.name, decl: d });
		if (r === STALE) return this.floor_only(d);
		this.identity();
		return r as Decision;
	}

	/** `d`'s decision with its trail (§17.1): the memo's when it kept one, else made again,
	 *  unobserved and kept out of the memo. */
	async explained(d: Decl): Promise<{ decision: Decision; trail: readonly Step[] }> {
		const had = this.decided.get(d.name);
		const trail = this.trails.get(d.name);
		if (had && trail) return { decision: had, trail };
		return this.#pipeline(d, true, false);
	}

	/** The chain's decision time so far: from its first read's start to its last decision. */
	get ms(): number {
		return this.#first_at < 0 ? 0 : this.#last_at - this.#first_at;
	}

	/** The memo's decision for `name`, if one landed. */
	peek(name: string): Decision | undefined {
		return this.decided.get(name);
	}

	/** A store walk (core's lookup, or the view ingest's) asks this chain for a decision. */
	walked(): void {
		this.#walked = true;
	}

	/** A sticky assignment's `og-a` entry as this chain's decision of it, when no read decided it:
	 *  what a store walk recomputed is what its view exposes (§15.1). */
	entry_decision(name: string, variant: string, revision: number): void {
		if (this.decided.has(name)) return;
		const d: Decision = Object.freeze({
			name,
			variant,
			value: undefined,
			by: 'stored' as const,
			revision,
			sticky: true,
			keep: 'record' as const,
			recomputable: true,
			ms: 0
		});
		this.decided.set(name, d);
	}

	/** A decision from the floor alone (an ended or unwired chain). */
	floor_only(d: Decl): Decision {
		const f = floor(d, { key: '', now: this.now }, null);
		return decision(d, f.variant, f.by, { recomputable: false, ms: 0, value: d.fallback });
	}

	/** The members load this chain reads: awaited once, at its first read. "An incomplete load is
	 *  not kept. The next session loads again"; this one decides every read under the load it got. */
	async members(): Promise<MembersLoad> {
		const r = await this.#members.get();
		return r === STALE ? { state: 'incomplete', pending: [] } : (r as MembersLoad);
	}

	/** The chain's identity: core's `og-vid` and the app's visitor, read once (§5.1). */
	identity(): Identity {
		if (this.#identity) return this.#identity;
		const app = this.inst.app;
		const forced = this.forcing().as;
		let sub: string | undefined;
		let vid: string | undefined;
		let bot = false;
		let from: Identity['from'] = 'nobody';
		if (this.kind !== 'stranger') {
			const v = app.unobserved(() => app.visitor(this.root));
			sub = typeof v?.sub === 'string' ? v.sub : undefined;
			bot = v?.bot === true;
			if (this.kind === 'forward') vid = typeof v?.vid === 'string' ? v.vid : undefined;
			else vid = app.unobserved(() => app.browserId(this.root));
			if (this.kind === 'forward') from = 'hop';
			else if (sub !== undefined || vid !== undefined) from = 'visitor';
		}
		if (forced.fresh && forced.key) {
			this.#identity = Object.freeze({
				sub: forced.key,
				vid: forced.key,
				bot,
				key: Object.freeze({ browser: forced.key, user: forced.key }),
				from: 'qa' as const
			});
			return this.#identity;
		}
		this.#identity = Object.freeze({
			sub,
			vid,
			bot,
			key: Object.freeze({ browser: vid ?? '', user: sub ?? '' }),
			from
		});
		return this.#identity;
	}

	/** The QA forcing of this chain (§16), read once. */
	forcing(): Forcing {
		if (this.#forcing) return this.#forcing;
		const c = this.inst.overrides;
		if (this.test?.forcing) return (this.#forcing = this.test.forcing);
		this.#forcing = c && this.kind === 'self' ? forcing_of(c, this.event, this.now) : NO_FORCING;
		return this.#forcing;
	}

	/** Whether this chain is an `og-as` chain: "every decision on an `og-as` request is
	 *  `recomputable: false`" and "`RECORD` treats an `as` chain as `override`" (§16.1). A forced
	 *  variant alone makes only its own member's decision an override. */
	qa(): boolean {
		return Object.keys(this.forcing().as).length > 0;
	}

	/** The chain's `og-a` (none without `stored()`, and none on a `fresh` QA chain). */
	jar(): Jar | undefined {
		const c = this.inst.stored;
		if (!c) return undefined;
		if (this.forcing().as.fresh) return undefined;
		this.#jar ??= new Jar(c, cookie_of(this.root.headers.get('cookie'), c.cookie));
		return this.#jar;
	}

	/** The jar if this chain opened it. */
	jar_if_open(): Jar | undefined {
		return this.#jar;
	}

	/** The hop's carried varies (§14): on a forward chain only. */
	carried(): Readonly<Record<string, unknown>> {
		if (this.kind !== 'forward') return {};
		const v = this.inst.app.unobserved(() => this.inst.app.visitor(this.root));
		const vary = v?.vary;
		return vary && typeof vary === 'object' ? (vary as Record<string, unknown>) : {};
	}

	/** The evaluation context for `needs` (§5.6): traits only when asked. */
	async context(needs: Needs): Promise<EvalContext<never>> {
		const traits = needs === 'traits' ? await this.#traits.get() : {};
		return {
			identity: this.identity(),
			traits: (traits === STALE ? {} : traits) as never,
			url: this.event.url,
			now: this.now,
			event: this.event
		};
	}

	/** An `io` for an adapter call. */
	io(signal: AbortSignal): AdapterIO {
		const root = this.root;
		const io = {
			event: this.event,
			signal,
			cookie: (name: string) => cookie_of(root.headers.get('cookie'), name),
			once: <R>(key: string, work: () => Promise<R>): Promise<R> =>
				this.#once.get({ key, work }).then((r) => {
					if (r === STALE) throw new Error('flags: the chain ended before io.once answered');
					return r as R;
				}),
			[SESSION]: this
		};
		return io;
	}

	/** Overrides, carried, schedule, adapters, floor (§5.3). "Each read decides in this order, and the
	 *  first answer wins: an override, a carried value, the schedule, each adapter that handles the
	 *  flag in the order you list them, then the floor." "An adapter whose `handles` excludes a flag
	 *  is skipped before anything is resolved for it." "A variant the flag doesn't declare is
	 *  ignored, so a typo never invents a bucket." "Outside its schedule a member reads its control,
	 *  stored entries included." */
	async #pipeline(
		d: Decl,
		keep_trail: boolean,
		keep: boolean
	): Promise<{ decision: Decision; trail: readonly Step[] }> {
		const t0 = clock.mono();
		if (this.#first_at < 0) this.#first_at = t0;
		const trail: Step[] | null = keep_trail ? [] : null;
		const done = (
			variant: string,
			by: DecidedBy,
			more: Partial<Decision> = {},
			read: string | null = null
		): { decision: Decision; trail: readonly Step[] } => {
			const qa = this.qa();
			const recomputable =
				read === null &&
				RECOMPUTE.decide({
					by,
					kind: d.kind === 'assignment' ? 'assignment' : 'declared',
					sticky: d.sticky,
					qa
				});
			const out = decision(d, variant, by, {
				value: d.fallback,
				...more,
				recomputable,
				ms: clock.mono() - t0
			});
			if (!keep || this.scope.closed) return { decision: out, trail: trail ?? [] };
			this.#last_at = clock.mono();
			this.decided.set(d.name, out);
			if (trail) this.trails.set(d.name, trail);
			return { decision: out, trail: trail ?? [] };
		};
		const control = d.variants[0]!;
		const forcing = this.forcing();
		const forced = forcing.set.get(d.name);
		if (this.inst.overrides) {
			const a = this.inst.adapters.find((x) => builtin_of(x) === 'overrides')!;
			if (forced !== undefined) {
				const r = accept(d, forced);
				if (r) {
					trail?.push({ adapter: a.name, outcome: 'answered' });
					return done(r.variant, 'override', { adapter: a.name });
				}
				trail?.push({ adapter: a.name, outcome: 'invalid' });
			} else trail?.push({ adapter: a.name, outcome: 'not-handled' });
		}
		if (this.kind === 'forward' && this.inst.adapters.some((x) => builtin_of(x) === 'carried')) {
			const v = this.carried()[`${this.inst.prefix}${d.name}`];
			const r = typeof v === 'string' ? accept(d, v) : null;
			trail?.push({ adapter: 'carried', outcome: r ? 'answered' : 'not-handled' });
			if (r) return done(r.variant, 'carried', { adapter: 'carried' });
		}
		const s = d.schedule;
		if (
			s &&
			((s.start !== undefined && this.now < s.start) || (s.end !== undefined && this.now >= s.end))
		) {
			trail?.push({ rule: 'schedule', outcome: 'took' });
			return done(control, 'schedule');
		}
		const key = d.identity === 'user' ? this.identity().key.user : this.identity().key.browser;
		const held = is_held(d, key, forcing.as.holdout);
		const q = query_of(d, held);
		for (const a of this.inst.adapters) {
			const kind = builtin_of(a);
			if (kind === 'overrides' || kind === 'carried') continue;
			const dc = (a as { decide?: LocalDecide<never> | RemoteDecide<never> }).decide;
			if (!dc) continue;
			if (kind === 'stored' && (d.keep !== 'record' || held)) {
				trail?.push({ adapter: a.name, outcome: 'not-handled' });
				continue;
			}
			if (!handles(dc.handles, q)) {
				trail?.push({ adapter: a.name, outcome: 'not-handled' });
				continue;
			}
			if (dc.local !== true && this.budget.$kind === 'spent') {
				trail?.push({ adapter: a.name, outcome: 'budget' });
				this.inst.metric({
					kind: 'adapter',
					adapter: a.name,
					capability: 'decide',
					ms: 0,
					outcome: 'skipped'
				});
				continue;
			}
			if (a.when && !this.inst.app.unobserved(() => a.when!(this.event))) {
				trail?.push({ adapter: a.name, outcome: 'when-false' });
				continue;
			}
			const ctx = await this.context(dc.request === false ? 'none' : (dc.needs ?? 'identity'));
			const canned = this.test?.answers?.[a.name];
			let answer: Answer | undefined;
			let outcome: Outcome;
			let ms = 0;
			let read: string | null = null;
			if (canned) {
				answer = canned[d.name];
				outcome = answer === undefined ? 'no-answer' : 'answered';
			} else if (dc.local === true) {
				const r = this.#local(a, dc as LocalDecide<never>, q, ctx);
				answer = r.answer;
				outcome = r.outcome;
				read = r.read;
			} else {
				const r = await this.#enqueue(a, dc as RemoteDecide<never>, q, ctx);
				answer = r.answer;
				outcome = r.outcome;
				ms = r.ms;
				read = r.read;
			}
			if (answer === undefined) {
				trail?.push({ adapter: a.name, outcome, ...(ms ? { ms } : {}) });
				continue;
			}
			const r = accept(d, answer);
			if (!r) {
				trail?.push({ adapter: a.name, outcome: 'invalid' });
				this.inst.health.once(`${a.name}:unknown:${d.name}`, () =>
					warn('flags_adapter_unknown_variant', {
						adapter: a.name,
						flag: d.name,
						variant: String(variant_text(answer))
					})
				);
				continue;
			}
			trail?.push({ adapter: a.name, outcome: 'answered', ...(ms ? { ms } : {}) });
			const by: DecidedBy = kind === 'stored' ? 'stored' : 'adapter';
			if (held && by === 'adapter' && r.variant !== control && this.inst.dev)
				this.inst.health.once(`${a.name}:held:${d.name}`, () =>
					warn('flags_holdout_ignored', { adapter: a.name, flag: d.name })
				);
			const value = r.has_value ? await this.#value(d, r.value) : d.fallback;
			return done(
				r.variant,
				by,
				{
					adapter: a.name,
					value,
					...(r.reason ? { reason: r.reason } : {}),
					...(r.vendorId ? { vendorId: r.vendorId } : {}),
					...(r.meta ? { answerMeta: r.meta } : {}),
					...(d.meta ? { queryMeta: d.meta } : {})
				},
				read
			);
		}
		const needs_ctx = d.rule !== undefined || d.eligible !== undefined || d.shape.t === 'target';
		const ctx = needs_ctx ? await this.context('traits') : undefined;
		const input = {
			key,
			now: this.now,
			...(forcing.as.holdout !== undefined ? { held: forcing.as.holdout } : {})
		};
		const f = this.inst.app.unobserved(() =>
			floor(d, { ...input, ...(ctx ? { ctx } : {}) }, trail)
		);
		if (ctx && this.inst.dev) this.#clock_probe(d, input, ctx, f.variant);
		return done(f.variant, f.by, d.meta ? { queryMeta: d.meta } : {});
	}

	/** "Dev says `flags_schedule_in_rule` once when a rule's answer differs between two calls with
	 *  the same context and different `now`": the floor again at each of {@link CLOCK_PROBES}. A
	 *  function that throws there depends on the clock too. */
	#clock_probe(
		d: Decl,
		input: { key: string; now: number; held?: boolean },
		ctx: EvalContext<never>,
		variant: string
	): void {
		for (const now of CLOCK_PROBES) {
			let other: string | null;
			try {
				other = this.inst.app.unobserved(() =>
					floor(d, { ...input, ctx: { ...ctx, now } }, null)
				).variant;
				// oxlint-disable-next-line ogygia/no-silent-failures -- a function that throws at another instant depends on the clock: said below as flags_schedule_in_rule
			} catch {
				other = null;
			}
			if (other === variant) continue;
			this.inst.health.once(`clock:${d.name}`, () =>
				warn('flags_schedule_in_rule', { name: d.name })
			);
			return;
		}
	}

	/** "A local adapter has no I/O: it is never skipped by the budget, has no timeout and waits for
	 *  no tick." */
	#local(
		a: Adapter,
		dc: LocalDecide<never>,
		q: Query,
		ctx: EvalContext<never>
	): { answer: Answer | undefined; outcome: Outcome; read: string | null } {
		const t0 = clock.mono();
		const g = dc.request === false ? this.#guard(a, ctx, this.scope.signal) : null;
		try {
			const out = this.inst.app.unobserved(() =>
				dc.run([q], g?.ctx ?? ctx, g?.io ?? this.io(this.scope.signal))
			);
			if (out && typeof (out as { then?: unknown }).then === 'function') {
				said_warning('flags_adapter_failed', { adapter: a.name });
				return { answer: undefined, outcome: 'failed', read: null };
			}
			this.inst.health.ok(`${a.name}:failed`);
			this.inst.metric({
				kind: 'adapter',
				adapter: a.name,
				capability: 'decide',
				ms: clock.mono() - t0,
				outcome: 'ok'
			});
			const answer = out?.[q.name];
			return {
				answer,
				outcome: answer === undefined ? 'no-answer' : 'answered',
				read: g?.read ?? null
			};
		} catch (e) {
			this.inst.health.once(`${a.name}:failed`, () =>
				warn('flags_adapter_failed', { adapter: a.name }, e)
			);
			this.inst.metric({
				kind: 'adapter',
				adapter: a.name,
				capability: 'decide',
				ms: clock.mono() - t0,
				outcome: 'failed'
			});
			return { answer: undefined, outcome: 'failed', read: null };
		}
	}

	/** The context and `io` of one call of the `request: false` adapter `a`. */
	#guard(a: Adapter, ctx: EvalContext<never>, signal: AbortSignal): Guarded {
		const plain = this.io(signal);
		const g: { ctx: EvalContext<never>; io: AdapterIO; read: string | null } = {
			ctx,
			io: plain,
			read: null
		};
		const reads = <R>(what: string, value: () => R): R => {
			g.read ??= what;
			if (is_dev()) said('flags_adapter_read_request', { adapter: a.name, read: what });
			else
				this.inst.health.once(`${a.name}:request`, () =>
					said('flags_adapter_read_request', { adapter: a.name, read: what })
				);
			return value();
		};
		g.ctx = {
			get identity() {
				return reads('`ctx.identity`', () => ctx.identity);
			},
			traits: ctx.traits,
			get url() {
				return reads('`ctx.url`', () => ctx.url);
			},
			now: ctx.now,
			get event() {
				return reads('`ctx.event`', () => ctx.event);
			}
		};
		g.io = {
			get event() {
				return reads('`io.event`', () => plain.event);
			},
			signal,
			cookie: (name) => reads(`\`io.cookie('${name}')\``, () => plain.cookie(name)),
			once: <R>(key: string, work: () => Promise<R>) => plain.once(key, work),
			[SESSION]: this
		} as AdapterIO;
		return g;
	}

	/** Asks a non-local adapter through its batch (§5.5). */
	#enqueue(
		a: Adapter,
		dc: RemoteDecide<never>,
		q: Query,
		ctx: EvalContext<never>
	): Promise<Called> {
		if (this.budget.$kind === 'unset') {
			this.budget.$go('running');
			this.scope.timeout(() => this.spend(), this.inst.budget);
		}
		let lane = this.lanes.get(a);
		if (!lane) this.lanes.set(a, (lane = { open: null, asking: null }));
		let batch = lane.open;
		if (!batch) {
			batch = { run: make_batch(), asks: [] };
			lane.open = batch;
			if (!lane.asking) this.#schedule(a, dc, batch, ctx);
		}
		const b = batch;
		return new Promise((resolve) => {
			b.asks.push({ q, settle: resolve });
		});
	}

	#schedule(a: Adapter, dc: RemoteDecide<never>, b: Batch, ctx: EvalContext<never>): void {
		// oxlint-disable-next-line ogygia/no-silent-failures -- #flush never rejects: each call settles its reads, a failure says flags_adapter_failed
		this.scope.timeout(() => void this.#flush(a, dc, b, ctx), 0);
	}

	/** The budget's timer fired (§5.7): every later non-local ask is skipped. "Once the budget is
	 *  spent, no remote adapter is asked again in that chain." */
	spend(): void {
		if (!this.budget.$move('running', 'spent')) return;
		const remote = this.inst.adapters
			.filter(
				(a) =>
					(a as { decide?: { local?: boolean } }).decide &&
					(a as { decide: { local?: boolean } }).decide.local !== true
			)
			.map((a) => a.name);
		this.inst.health.once('budget', () =>
			warn('flags_budget_spent', { adapters: remote.join(', ') })
		);
	}

	async #flush(
		a: Adapter,
		dc: RemoteDecide<never>,
		b: Batch,
		ctx: EvalContext<never>
	): Promise<void> {
		b.run.$go('asking');
		const lane = this.lanes.get(a)!;
		lane.open = null;
		lane.asking = b;
		const max = dc.batch?.max ?? BATCH_MAX;
		const chunks: Asked[][] = [];
		for (let i = 0; i < b.asks.length; i += max) chunks.push(b.asks.slice(i, i + max));
		await Promise.all(chunks.map((chunk) => this.#call(a, dc, chunk, ctx)));
		b.run.$go('answered');
		lane.asking = null;
		if (lane.open && !this.scope.closed) this.#schedule(a, dc, lane.open, ctx);
	}

	/** One call of a batch's chunk. "A call still out when the request ends is aborted, and its
	 *  answer decides nothing." "An adapter that times out or throws gives no answer, and the read
	 *  goes on down the order; an answer that lands after its timeout is dropped." */
	async #call(
		a: Adapter,
		dc: RemoteDecide<never>,
		asks: Asked[],
		ctx: EvalContext<never>
	): Promise<void> {
		const t0 = clock.mono();
		let g: Guarded | null = null;
		const settle = (answers: Answers | undefined, outcome: Outcome) => {
			const ms = clock.mono() - t0;
			for (const x of asks) {
				const answer = answers?.[x.q.name];
				x.settle({
					answer,
					outcome: answer === undefined && outcome === 'answered' ? 'no-answer' : outcome,
					ms,
					read: g?.read ?? null
				});
			}
		};
		if (this.budget.$kind === 'spent') {
			settle(undefined, 'budget');
			return;
		}
		const child = this.scope.child();
		const timeout = dc.timeout ?? DECIDE_TIMEOUT_MS;
		let timed_out = false;
		child.timeout(() => {
			timed_out = true;
			child.close();
		}, timeout);
		const gave_up = (): void => {
			if (timed_out)
				this.inst.health.once(`${a.name}:timeout`, () =>
					warn('flags_adapter_timeout', { adapter: a.name, ms: timeout })
				);
			this.inst.metric({
				kind: 'adapter',
				adapter: a.name,
				capability: 'decide',
				ms: clock.mono() - t0,
				outcome: timed_out ? 'timeout' : 'skipped'
			});
			settle(undefined, timed_out ? 'timeout' : 'failed');
		};
		try {
			const r = $await(
				child.task((signal) => {
					g = dc.request === false ? this.#guard(a, ctx, signal) : null;
					return this.inst.app.unobserved(() =>
						dc.run(
							asks.map((x) => x.q),
							g?.ctx ?? ctx,
							g?.io ?? this.io(signal)
						)
					);
				}),
				gave_up()
			);
			child.close();
			const ms = clock.mono() - t0;
			this.inst.health.ok(`${a.name}:timeout`);
			this.inst.health.ok(`${a.name}:failed`);
			this.inst.metric({
				kind: 'adapter',
				adapter: a.name,
				capability: 'decide',
				ms,
				outcome: 'ok'
			});
			settle(r as Answers, 'answered');
		} catch (e) {
			child.close();
			this.inst.health.once(`${a.name}:failed`, () =>
				warn('flags_adapter_failed', { adapter: a.name }, e)
			);
			this.inst.metric({
				kind: 'adapter',
				adapter: a.name,
				capability: 'decide',
				ms: clock.mono() - t0,
				outcome: 'failed'
			});
			settle(undefined, 'failed');
		}
	}

	async #value(d: Decl, value: unknown): Promise<unknown> {
		const schema = d.value;
		if (!schema) return value;
		const r = await schema['~standard'].validate(value);
		if ('issues' in r && r.issues) {
			this.inst.health.once(`value:${d.name}`, () => warn('flags_value_invalid', { flag: d.name }));
			return d.fallback;
		}
		this.inst.health.ok(`value:${d.name}`);
		return (r as { value: unknown }).value;
	}

	async #load_traits(): Promise<Readonly<Record<string, unknown>>> {
		const forced = this.forcing().as.traits ?? this.test?.traits;
		if (forced) return forced;
		const out: Record<string, unknown> = {};
		const identity = this.identity();
		await Promise.all(
			this.inst.adapters.map(async (a) => {
				const c = (
					a as {
						context?: {
							provides: readonly string[];
							timeout?: number;
							run: (i: Identity, io: AdapterIO) => unknown;
						};
					}
				).context;
				if (!c) return;
				if (a.when && !this.inst.app.unobserved(() => a.when!(this.event))) return;
				const child = this.scope.child();
				const t0 = clock.mono();
				child.timeout(() => child.close(), c.timeout ?? CONTEXT_TIMEOUT_MS);
				try {
					const r = $await(
						child.task((signal) =>
							this.inst.app.unobserved(() => c.run(identity, this.io(signal)))
						),
						this.inst.metric({
							kind: 'adapter',
							adapter: a.name,
							capability: 'context',
							ms: clock.mono() - t0,
							outcome: 'timeout'
						})
					);
					child.close();
					this.inst.metric({
						kind: 'adapter',
						adapter: a.name,
						capability: 'context',
						ms: clock.mono() - t0,
						outcome: 'ok'
					});
					for (const [k, v] of Object.entries((r as Record<string, unknown>) ?? {})) {
						if (c.provides.includes(k)) out[k] = v;
						else if (this.inst.dev)
							this.inst.health.once(`${a.name}:unprovided:${k}`, () =>
								warn('flags_trait_unprovided', { adapter: a.name, key: k })
							);
					}
				} catch (e) {
					child.close();
					this.inst.health.once(`${a.name}:failed`, () =>
						warn('flags_adapter_failed', { adapter: a.name }, e)
					);
					this.inst.metric({
						kind: 'adapter',
						adapter: a.name,
						capability: 'context',
						ms: clock.mono() - t0,
						outcome: 'failed'
					});
				}
			})
		);
		for (const [k, spec] of Object.entries(this.inst.traits)) {
			if ('from' in spec && 'schema' in spec) {
				const from = spec.from;
				const raw =
					'header' in from
						? (this.root.headers.get(from.header) ?? undefined)
						: cookie_of(this.root.headers.get('cookie'), from.cookie);
				if (raw !== undefined) out[k] = raw;
			}
		}
		const valid: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(out)) {
			const spec = this.inst.traits[k];
			if (!spec) {
				valid[k] = v;
				continue;
			}
			const schema: StandardSchemaV1 =
				'schema' in spec && 'from' in spec ? spec.schema : (spec as StandardSchemaV1);
			const r = await schema['~standard'].validate(v);
			if ('issues' in r && r.issues) {
				this.inst.health.once(`trait:${k}`, () => warn('flags_trait_invalid', { key: k }));
				continue;
			}
			this.inst.health.ok(`trait:${k}`);
			valid[k] = (r as { value: unknown }).value;
		}
		return Object.freeze(valid);
	}

	/** This week, for `og-a` stamps. */
	week(): number {
		return week_of(this.now);
	}
}

function make_life(): LifeRun {
	return $machine.$run(LIFE);
}

function make_budget(): BudgetRun {
	return $machine.$run(BUDGET);
}

/** Which built-in an adapter is, if any. */
export function builtin_of(a: Adapter): 'overrides' | 'carried' | 'stored' | undefined {
	return (a as { [BUILTIN]?: 'overrides' | 'carried' | 'stored' })[BUILTIN];
}

/** The session behind a built-in's `io`. */
export function session_of_io(io: object): Session | undefined {
	return (io as { [SESSION]?: Session })[SESSION];
}

/** Whether a decider whose `handles` is `h` handles the query `q`. */
export function handles(h: LocalDecide<never>['handles'], q: Query): boolean {
	if (h === undefined) return true;
	if (typeof h === 'function') return h(q);
	if ('prefix' in h) return q.name.startsWith(h.prefix);
	return (h as readonly string[]).includes(q.name);
}

function variant_text(a: Answer): unknown {
	if (typeof a === 'object' && a !== null) return a.variant;
	return a;
}

/** An answer, if `ANSWER` accepts it for `d`. */
export function accept(
	d: Decl,
	a: unknown
): {
	variant: string;
	has_value: boolean;
	value?: unknown;
	reason?: string;
	vendorId?: string;
	meta?: Record<string, unknown>;
} | null {
	let form: 'string' | 'boolean' | 'object' | 'other' = 'other';
	let variant: string | undefined;
	if (typeof a === 'string') {
		form = 'string';
		variant = a;
	} else if (typeof a === 'boolean') {
		form = 'boolean';
		variant = a ? 'on' : 'off';
	} else if (
		a !== null &&
		typeof a === 'object' &&
		typeof (a as { variant?: unknown }).variant === 'string'
	) {
		form = 'object';
		variant = (a as { variant: string }).variant;
	}
	const in_set = variant !== undefined && d.variants.includes(variant);
	if (form === 'other') return null;
	const plan = ANSWER.decide({ kind: d.kind, form, in_set });
	if (!plan.accept) return null;
	if (form !== 'object') return { variant: variant!, has_value: false };
	const o = a as {
		value?: unknown;
		reason?: string;
		vendorId?: string;
		meta?: Record<string, unknown>;
	};
	return {
		variant: variant!,
		has_value: 'value' in o && o.value !== undefined,
		value: o.value,
		...(o.reason ? { reason: o.reason } : {}),
		...(o.vendorId ? { vendorId: o.vendorId } : {}),
		...(o.meta ? { meta: o.meta } : {})
	};
}

/** A frozen decision. */
export function decision(
	d: Decl,
	variant: string,
	by: DecidedBy,
	more: Partial<Decision> & { recomputable: boolean; ms: number }
): Decision {
	return Object.freeze({
		name: d.name,
		variant,
		value: more.value,
		by,
		...(more.adapter ? { adapter: more.adapter } : {}),
		...(more.reason ? { reason: more.reason } : {}),
		...(more.vendorId ? { vendorId: more.vendorId } : {}),
		...(more.queryMeta ? { queryMeta: more.queryMeta } : {}),
		...(more.answerMeta ? { answerMeta: more.answerMeta } : {}),
		revision: d.revision,
		sticky: d.sticky,
		keep: d.keep,
		recomputable: more.recomputable,
		ms: more.ms
	});
}

/** Two assignments of one name are one iff their variants, sticky and revision agree (§8.3). */
export function same_assignment(a: Decl, b: Decl): boolean {
	if (a.sticky !== b.sticky || a.revision !== b.revision) return false;
	if (a.variants.length !== b.variants.length) return false;
	const wa = a.shape.t === 'weights' ? a.shape.w : [];
	const wb = b.shape.t === 'weights' ? b.shape.w : [];
	return a.variants.every((v, i) => v === b.variants[i] && wa[i] === wb[i]);
}

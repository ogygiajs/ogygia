/**
 * The public types of `@ogygia/flags` (flags spec §4.1): the instance, its declarations, members,
 * decisions, adapters, events and observability. The values live beside them (./index.ts).
 *
 * @packageDocumentation
 */
import type { RequestEvent } from '@sveltejs/kit';
import type { Scope } from '@ogygia/machine';
import type { View } from '@ogygia/core/plugin';
import type { Readable, VaryOwnerHandle } from '@ogygia/core/server';
import type { EdgeManifest } from './pure.ts';

/** The Standard Schema interface (standardschema.dev), with its input and output: the `~standard`
 *  shape Valibot, Zod and ArkType implement. Types only. */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
	readonly '~standard': {
		readonly version: 1;
		readonly vendor: string;
		readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
		readonly types?: { readonly input: Input; readonly output: Output } | undefined;
	};
}
/** A Standard Schema's result. */
export type StandardResult<Output> =
	| { readonly value: Output; readonly issues?: undefined }
	| { readonly issues: ReadonlyArray<{ readonly message: string }> };
/** Reads a Standard Schema's output type. */
export declare namespace StandardSchemaV1 {
	type InferOutput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['output'];
}

/** A trait is a schema (filled by `context` adapters), or a schema read from the request itself
 *  (`from`: a header or cookie, read unobserved, no adapter call, §8.1). */
export type TraitSpec =
	| StandardSchemaV1
	| { readonly schema: StandardSchemaV1; readonly from: { header: string } | { cookie: string } };
export type TraitSchemas = Record<string, TraitSpec>;
export type SchemaOf<X> = X extends { readonly schema: infer S extends StandardSchemaV1 }
	? S
	: X extends StandardSchemaV1
		? X
		: never;
export type TraitsOf<S extends TraitSchemas> = {
	[K in keyof S]?: StandardSchemaV1.InferOutput<SchemaOf<S[K]>>;
};

/** Anything carrying the request: Kit's RequestEvent, the router's Ctx. */
export interface FlagsEventLike {
	readonly request: Request;
}

export interface Identity {
	/** From the app's `visitor` (the person). */
	readonly sub: string | undefined;
	/** Core's `og-vid` (`app.browserId`), never the app's (#107); under a hop, the hop's. */
	readonly vid: string | undefined;
	readonly bot: boolean;
	/** The bucketing key per member identity (§7.8): `browser` = `vid ?? ''` (the cookie an edge
	 *  hashes, so origin and edge always agree, and a sign-in changes nothing); `user` = `sub ?? ''`.
	 *  `''` = nobody: hashed steps answer control, `by: 'no-identity'`. */
	readonly key: { readonly browser: string; readonly user: string };
	readonly from: 'visitor' | 'hop' | 'qa' | 'nobody';
}

export interface HoldoutSpec {
	/** Percent of identities held out, 0–100 (two decimals). */
	readonly pct: number;
	/** Part of the holdout's salt. Raising it re-draws who is held out. Default 0. */
	readonly revision?: number;
}

export interface DefineFlagsOptions<S extends TraitSchemas, I extends string> {
	/** Required (#88). Varies are `flag@<id>:<name>`; members carry `I`, so `read` takes only its
	 *  own. Charset [a-z0-9-], ≤ 32. */
	id: I;
	traits?: S;
	adapters: readonly Adapter<TraitsOf<S>>[];
	/** Kept out of every experiment and every weights/rollout flag of this instance (§7.2). */
	holdout?: HoldoutSpec;
	/** ms for all non-`local` adapter calls of a chain together. Default 400. */
	budget?: number;
	/** Built-in checks. Sample ratio is on by default in production (§7.6). */
	checks?: { sampleRatio?: false | { min?: number; p?: number } };
	/** Synchronous metric sink (§17.3). A throwing sink is `flags_metrics_failed`, once. */
	metrics?: (m: FlagMetric) => void;
	/** A response header listing the chain's decisions, for edge logs. Default off. */
	header?: string | false;
}

/** Declares members. An instance, a layer and a namespace are all declarers. */
export interface Declarer<T extends Record<string, unknown>, I extends string> {
	flag(
		name: string,
		shape?: undefined,
		opts?: BoolFlagOptions<never, false>
	): Flag<'off' | 'on', never, false, I>;
	flag<Value = never, const St extends boolean = false>(
		name: string,
		rollout: number,
		opts?: BoolFlagOptions<Value, St>
	): Flag<'off' | 'on', Value, St, I>;
	flag<Value = never, const St extends boolean = false>(
		name: string,
		target: (c: EvalContext<T>) => boolean | undefined,
		opts?: BoolFlagOptions<Value, St>
	): Flag<'off' | 'on', Value, St, I>;
	flag<const V extends string, Value = never, const St extends boolean = true>(
		name: string,
		weights: Record<V, number>,
		opts?: VariantFlagOptions<V, T, Value, St>
	): Flag<V, Value, St, I>;
	/** An experiment: a sticky variant flag with traffic, eligibility, a schedule and metrics (§7.1). */
	experiment<const V extends string, Value = never>(
		name: string,
		spec: ExperimentSpec<V, T, Value>
	): Experiment<V, Value, I>;
	/** A data-driven member (a CMS test), made per request from the entry it came with (§8). */
	assignment<const V extends string, const St extends boolean = true>(
		spec: AssignSpec<V, T, St>
	): Assignment<V, St, I>;
}

export interface Flags<T extends Record<string, unknown>, I extends string> extends Declarer<T, I> {
	readonly id: I;
	/** The vary owner, opaque to the app (#89): `ogygia.handle({ vary: { owners: [flags.owner] } })`. */
	readonly owner: VaryOwnerHandle;
	/** A layer: experiments in it get fixed, disjoint lane ranges (§7.3). */
	layer<const Id extends BucketBy = 'browser'>(name: string, spec?: LayerSpec<Id>): Layer<T, I, Id>;
	/** Names declared through it become `<ns>/<name>` (#104). `ns` charset [a-z0-9@._/-]. */
	namespace(ns: string): Declarer<T, I> & {
		layer<const Id extends BucketBy = 'browser'>(
			name: string,
			spec?: LayerSpec<Id>
		): Layer<T, I, Id>;
	};

	/** THE read. Decides every member (memoized per chain, batched per adapter), notes their varies
	 *  into the running render's read set (keyed when recomputable), and returns plain frozen data.
	 *  Sticky decisions are persisted at the answer (§9); views are counted at the request's end
	 *  (§15). Never rejects. */
	read<const M extends Members<I>>(event: FlagsEventLike, members: M): Promise<Values<M>>;
	/** The same read, returning each member's `Decision`. */
	decisions<const M extends Members<I>>(
		event: FlagsEventLike,
		members: M
	): Promise<{ readonly [K in keyof M]: Decision<VariantOf<M[K]>> }>;
	/** The read with every decision's trail (§17.1). `null` unless `overrides().allow(event)` passes
	 *  (or in dev). Reads nothing into the read set and persists nothing. */
	explain<const M extends Members<I>>(
		event: FlagsEventLike,
		members: M
	): Promise<{ readonly [K in keyof M]: Explained<VariantOf<M[K]>> } | null>;

	/** A conversion for every adapter with `track`. Never throws. */
	track(
		event: FlagsEventLike,
		name: string,
		opts?: {
			value?: number;
			props?: Record<string, string | number | boolean>;
			/** Sticky members (their arm is the visitor's wherever it is read), or `'active'` (#109):
			 *  every valid `og-a` entry, plus every pure sticky member of this instance's build
			 *  catalog (§17.4) whose `decidePure` for this visitor is an assignment (`by: 'weights'`
			 *  or `'rollout'`, inside its schedule, not held, in its lanes and traffic). Computed
			 *  unobserved; nothing is noted or persisted. It includes experiments this visitor has
			 *  not seen: an analysis joins conversions to exposures. */
			assignments?: readonly StickyMember<I>[] | 'active';
		}
	): Promise<void>;

	/** A signed link that forces variants and identity for whoever opens it (§16.2). `null` unless
	 *  `overrides().allow(event)` passes. */
	qaLink(event: FlagsEventLike, opts: QaLinkOptions<I>): Promise<URL | null>;

	/** Every member the app declares on this instance, from the first request: the members module
	 *  (`virtual:ogygia/flags-members`, §4.3 item 4) is loaded before the first decision, never
	 *  "the members this process happened to load" (#110). Inside a declaring module's own
	 *  evaluation: `flags_catalog_in_declaration`, never a wait (#124). */
	catalog(): Promise<readonly FlagInfo[]>;
	/** The pure decisions' data, for an edge runtime (§10.1). */
	edgeManifest(): EdgeManifest;
}

export interface Schedule {
	/** ISO 8601 with an offset (`2027-01-05T09:00Z`), or epoch ms. Before it: control. */
	readonly start?: string | number;
	/** After it: control. */
	readonly end?: string | number;
}

/** What a hashed member buckets on (§7.8). `'browser'` (default): core's `og-vid`, edge-computable.
 *  `'user'`: `sub` only: one arm per person across browsers; origin-decided (impure), anonymous
 *  visitors read control (`by: 'no-identity'`), pages that read it are private at an edge. */
export type BucketBy = 'browser' | 'user';

export interface CommonFlagOptions<St extends boolean> {
	identity?: BucketBy;
	/** Part of the bucketing salt (`${name}~${revision}:${key}`, §5.4) and the stored entry's tag.
	 *  Default 0. Raising it re-buckets everyone and drops their stored entries. */
	revision?: number;
	/** Keep the visitor's arm across visits. Default: true for weights, false for booleans. How it
	 *  is kept is the member's `keep` (#108): by hash when pure, by an `og-a` entry otherwise. */
	sticky?: St;
	/** Outside it, the flag answers its control (`by: 'schedule'`), whatever is stored (§7.4). */
	schedule?: Schedule;
	description?: string;
	owner?: string;
}
export interface BoolFlagOptions<Value, St extends boolean> extends CommonFlagOptions<St> {
	value?: StandardSchemaV1<unknown, Value>;
	fallback?: Value;
}
export interface VariantFlagOptions<
	V extends string,
	T,
	Value,
	St extends boolean
> extends CommonFlagOptions<St> {
	rule?: (c: EvalContext<T>) => NoInfer<V> | undefined;
	value?: StandardSchemaV1<unknown, Value>;
	fallback?: Value;
}

export interface ExperimentSpec<V extends string, T, Value> {
	/** The split among visitors in the experiment. The first variant is the control. */
	variants: Record<V, number>;
	/** Percent of eligible identities that enter, 0–100. Default 100. Others: control, `by: 'traffic'`. */
	traffic?: number;
	/** Who may enter. `false` or `undefined` → control, `by: 'eligibility'`. Makes the experiment impure (§10.1). */
	eligible?: (c: EvalContext<T>) => boolean | undefined;
	schedule?: Schedule;
	revision?: number;
	/** Metric and guardrail names, passed to sinks with the catalog (§7.5). */
	metrics?: readonly string[];
	guardrails?: readonly string[];
	identity?: BucketBy;
	/** false: this experiment ignores the holdouts (a test of the holdout itself). Default true. */
	holdout?: boolean;
	value?: StandardSchemaV1<unknown, Value>;
	fallback?: Value;
	description?: string;
	owner?: string;
}

export interface LayerSpec<Id extends BucketBy = BucketBy> {
	/** Number of lanes. Default 100. */
	lanes?: number;
	/** Part of the lane salt. Raising it re-draws every lane. Default 0. */
	revision?: number;
	/** A holdout scoped to this layer, on top of the instance's. */
	holdout?: HoldoutSpec;
	/** Lanes are drawn on this identity, and its members take it (#115: mixing is a type error;
	 *  `flags_identity_mixed` stays as the run-time backstop). Default `'browser'`. */
	identity?: Id;
}
/** A layer member's identity is its layer's: omitted, it inherits; another is TS2322 (#125).
 *  Lane bounds (`[0, lanes)`, no overlap) stay run-time checks (`flags_lanes_invalid`,
 *  `flags_layer_overlap`): literal-number arithmetic in types is not worth its cost (#115). */
export type InLayer<S, Id extends BucketBy> = Omit<S, 'identity'> & {
	lanes: readonly [number, number];
	identity?: Id;
};
export interface Layer<
	T extends Record<string, unknown>,
	I extends string,
	Id extends BucketBy = 'browser'
> {
	readonly name: string;
	readonly lanes: number;
	readonly identity: Id;
	/** `lanes: [from, to)`. Ranges of one layer may not overlap (`flags_layer_overlap`). */
	experiment<const V extends string, Value = never>(
		name: string,
		spec: InLayer<ExperimentSpec<V, T, Value>, Id>
	): Experiment<V, Value, I>;
	flag<const V extends string, Value = never>(
		name: string,
		weights: Record<V, number>,
		opts: InLayer<VariantFlagOptions<V, T, Value, true>, Id>
	): Flag<V, Value, true, I>;
	/** The free lane ranges, for planning. */
	free(): readonly (readonly [number, number])[];
}

/** The brand every member carries: its kind. */
export const MEMBER: unique symbol = Symbol.for('ogygia.flags.member');
/** `'off' | 'on'` reads as a boolean; any other set reads as its variant. */
export type Projected<V extends string> = [V] extends ['off' | 'on']
	? ['off' | 'on'] extends [V]
		? boolean
		: V
	: V;

/** Every member is also a `Readable` of its own value: a router gate, page slot or mount takes it
 *  directly (§13). */
export interface FlagBase<V extends string, St extends boolean, I extends string> extends Readable<
	Projected<V>
> {
	readonly [MEMBER]: 'flag';
	readonly instance: I;
	readonly name: string;
	/** The vary it is noted under: `flag@main:hero`. */
	readonly vary: string;
	readonly kind: 'boolean' | 'variant' | 'experiment';
	readonly variants: readonly V[];
	readonly sticky: St;
	/** How the arm is kept (#108). `'hash'`: pure; the arm is a function of (program, key), stable
	 *  while the program is; every program change that moves an assigned key needs a new
	 *  `revision` (§7.7). `'record'`: an `og-a` entry keeps it across program changes. `'none'`:
	 *  not sticky. Fixed when the instance is defined (purity depends on the adapters' `handles`). */
	readonly keep: KeepOf<St>;
	readonly identity: BucketBy;
	/** A member (→ `map[variant]`), and a `Readable` of the same. */
	pick<const M extends Record<V, unknown>>(map: M): FlagPick<V, M[V], I>;
	/** A forced variant, for `qaLink` and tests (§16). */
	force(variant: V): Forced<I>;
}
export type Keep = 'hash' | 'record' | 'none';
export type KeepOf<St extends boolean> = [St] extends [true]
	? 'hash' | 'record'
	: [St] extends [false]
		? 'none'
		: Keep;
/** `withValue` exists only on a flag declared with `value` (#71). */
export type Flag<
	V extends string,
	Value = never,
	St extends boolean = boolean,
	I extends string = string
> = FlagBase<V, St, I> &
	([Value] extends [never] ? {} : { readonly withValue: WithValue<V, Value, I> });
export type Experiment<V extends string, Value, I extends string> = Flag<V, Value, true, I> & {
	readonly kind: 'experiment';
	readonly metrics: readonly string[];
};

export interface WithValue<V extends string, Value, I extends string> extends Readable<{
	readonly variant: V;
	readonly value: Value;
}> {
	readonly [MEMBER]: 'withValue';
	readonly instance: I;
	/** The payload vary, `flag@main:<name>~v`. */
	readonly vary: string;
	readonly flag: FlagBase<V, boolean, I>;
}
export interface Assignment<
	V extends string,
	St extends boolean,
	I extends string
> extends Readable<V> {
	readonly [MEMBER]: 'assignment';
	readonly instance: I;
	readonly name: string;
	readonly vary: string;
	readonly variants: readonly V[];
	readonly sticky: St;
	/** Assignments are never pure: `'record'` when sticky. */
	readonly keep: [St] extends [true] ? 'record' : [St] extends [false] ? 'none' : 'record' | 'none';
}
export interface FlagPick<V extends string, R, I extends string> extends Readable<R> {
	readonly [MEMBER]: 'pick';
	readonly instance: I;
	readonly flag: FlagBase<V, boolean, I>;
}
/** The brand of a forced variant: its instance. */
export const FORCED: unique symbol = Symbol.for('ogygia.flags.forced');
export interface Forced<I extends string> {
	readonly [FORCED]: I;
	readonly name: string;
	readonly variant: string;
}

/** What every member shares: its kind, its instance, and its value as a `Readable`. */
export interface Member<I extends string> extends Readable<unknown> {
	readonly [MEMBER]: 'flag' | 'withValue' | 'assignment' | 'pick';
	readonly instance: I;
}
/** A member whose arm is the visitor's wherever it is read: kept by hash or by record. */
export interface StickyMember<I extends string> extends Member<I> {
	readonly [MEMBER]: 'flag' | 'assignment';
	readonly sticky: true;
	readonly keep: 'hash' | 'record';
}
/** An `undefined` member is not read, and its value is `undefined`. */
export type Members<I extends string> = Readonly<Record<string, Member<I> | undefined>>;
export type Values<M> = {
	readonly [K in keyof M]: undefined extends M[K]
		? ValueOf<Exclude<M[K], undefined>> | undefined
		: ValueOf<M[K]>;
};
export type ValueOf<X> = X extends Readable<infer R> ? R : never;
export type VariantOf<X> = X extends
	| FlagBase<infer V, boolean, string>
	| WithValue<infer V, unknown, string>
	| Assignment<infer V, boolean, string>
	| FlagPick<infer V, unknown, string>
	? V
	: string;

export interface AssignSpec<V extends string, T, St extends boolean> {
	/** Namespaced (`cms:<id>`). Charset [A-Za-z0-9_.:@/-], ≤ 96 chars. */
	name: string;
	variants: readonly { id: V; weight: number }[];
	rule?: (c: EvalContext<T>) => NoInfer<V> | undefined;
	sticky?: St;
	revision?: number;
	meta?: Readonly<Record<string, unknown>>;
}

export type DecidedBy =
	| 'override'
	| 'carried'
	| 'schedule'
	| 'adapter'
	| 'stored'
	| 'holdout'
	| 'layer'
	| 'eligibility'
	| 'rule'
	| 'traffic'
	| 'weights'
	| 'rollout'
	| 'default'
	| 'no-identity';

export interface Decision<V extends string = string, Value = unknown> {
	readonly name: string;
	readonly variant: V;
	readonly value: Value | undefined;
	readonly by: DecidedBy;
	readonly adapter?: string;
	readonly reason?: string;
	readonly vendorId?: string;
	readonly queryMeta?: Readonly<Record<string, unknown>>;
	readonly answerMeta?: Readonly<Record<string, unknown>>;
	readonly revision: number;
	readonly sticky: boolean;
	readonly keep: Keep;
	readonly recomputable: boolean;
	/** The decision's pipeline time, adapters included. */
	readonly ms: number;
}
/** Each step the pipeline took for one decision, in order (#101). */
export type Step =
	| {
			readonly adapter: string;
			readonly outcome:
				| 'answered'
				| 'not-handled'
				| 'when-false'
				| 'budget'
				| 'timeout'
				| 'failed'
				| 'invalid'
				| 'no-answer';
			readonly ms?: number;
	  }
	| {
			readonly rule:
				| 'schedule'
				| 'holdout'
				| 'layer'
				| 'eligibility'
				| 'target'
				| 'rule'
				| 'traffic'
				| 'weights'
				| 'rollout';
			readonly outcome: 'took' | 'passed';
			readonly detail?: string;
	  };
export interface Explained<V extends string = string> extends Decision<V> {
	readonly trail: readonly Step[];
}

export interface EvalContext<T> {
	readonly identity: Identity;
	readonly traits: Readonly<T>;
	readonly url: URL;
	readonly now: number;
	/** The request, read unobserved: what a rule reads of it notes no vary. */
	readonly event: RequestEvent;
}

/** What a decider handles: a static list or prefix (the flag stays pure when it is not covered,
 *  §10.1), or a function (any flag it could cover is impure). */
export type Handles = readonly string[] | { readonly prefix: string } | ((q: Query) => boolean);
export type Needs = 'none' | 'identity' | 'traits';

export interface LocalDecide<T> {
	/** No I/O: never skipped by the budget, no timeout, no batch tick. A thenable from `run` is
	 *  `flags_adapter_failed` (dev throws). */
	readonly local: true;
	readonly handles?: Handles;
	/** `false`: the answers don't depend on the request, so they are the same for every visitor at
	 *  one time. A flag only such adapters decide, with no split, rule, eligibility or holdout, is
	 *  shared by every cache. `run` may not read `io.cookie`, `io.event`, `ctx.event`, `ctx.url` or
	 *  `ctx.identity` (`flags_adapter_read_request`: dev throws; production says it and decides per
	 *  visitor), and the adapter may have no `when` and no `needs` but `'none'`. */
	readonly request?: false;
	/** Default 'identity'. */
	readonly needs?: Needs;
	run(queries: readonly Query[], ctx: EvalContext<T>, io: AdapterIO): Answers;
}
export interface RemoteDecide<T> {
	readonly local?: false;
	readonly handles?: Handles;
	/** `false`: the answers don't depend on the request, so they are the same for every visitor at
	 *  one time. A flag only such adapters decide, with no split, rule, eligibility or holdout, is
	 *  shared by every cache. `run` may not read `io.cookie`, `io.event`, `ctx.event`, `ctx.url` or
	 *  `ctx.identity` (`flags_adapter_read_request`: dev throws; production says it and decides per
	 *  visitor), and the adapter may have no `when` and no `needs` but `'none'`. */
	readonly request?: false;
	readonly needs?: Needs;
	/** In ms, default 200. */
	readonly timeout?: number;
	/** Queries per call; more are split into calls in one tick. Default 100. */
	readonly batch?: { readonly max?: number };
	run(queries: readonly Query[], ctx: EvalContext<T>, io: AdapterIO): Answers | Promise<Answers>;
}
export interface ContextCapability<T> {
	/** The trait keys it fills; others it returns are dropped (`flags_trait_unprovided`, dev). */
	readonly provides: readonly (keyof T & string)[];
	/** In ms, default 150. */
	readonly timeout?: number;
	run(identity: Identity, io: AdapterIO): Partial<T> | Promise<Partial<T>>;
}
export interface RecordCapability {
	/** At the answer (§9.1), for each decision the answer read that `RECORD` keeps. */
	run(decided: Decision, io: RecordIO): void;
}
export interface TrackCapability {
	/** Default 25 / 2000 ms. */
	readonly batch?: { readonly max?: number; readonly ms?: number };
	/** One batch. `idempotencyKey` is the batch id (§15.4): a sink that sees it twice drops the
	 *  second. Reject to retry (`FLAGS_SEND`). */
	send(
		events: readonly FlagEvent[],
		io: { readonly signal: AbortSignal; readonly idempotencyKey: string }
	): Promise<void>;
}
export interface CatalogCapability {
	run(io: { readonly signal: AbortSignal }): Promise<readonly CatalogEntry[]>;
}
export interface ChangesCapability {
	/** Names whose answer may have changed. Owned by `owner` (closed with the instance). Each batch
	 *  evicts and purges those varies everywhere (§2.8, §6.5). */
	watch(owner: Scope): AsyncIterable<readonly string[]>;
}
export interface CatalogEntry {
	readonly name: string;
	readonly variants?: readonly string[];
}

export interface AdapterCommon {
	/** Unique in its instance (`flags_adapter_name_taken`). */
	readonly name: string;
	/** Cookies only this adapter reads (trailing `*` = prefix): owned by the instance (§2.2). */
	readonly cookies?: readonly string[];
	/** Request-time gate for every capability. Runs unobserved. */
	when?(event: RequestEvent): boolean;
	/** Once per instance, with a scope that closes with it. */
	open?(owner: Scope): void;
}
export interface Capabilities<T> {
	decide: LocalDecide<T> | RemoteDecide<T>;
	context: ContextCapability<T>;
	record: RecordCapability;
	track: TrackCapability;
	catalog: CatalogCapability;
	changes: ChangesCapability;
}
/** At least one capability, by type (#100). */
export type Adapter<T = Record<string, unknown>> = AdapterCommon &
	{
		[C in keyof Capabilities<T>]: Pick<Capabilities<T>, C> & Partial<Omit<Capabilities<T>, C>>;
	}[keyof Capabilities<T>];

export interface Query {
	readonly name: string;
	readonly kind: 'boolean' | 'variant' | 'experiment' | 'assignment';
	readonly variants: readonly string[];
	readonly revision: number;
	readonly sticky: boolean;
	/** The identity is held out of this query (§7.2): a vendor should answer control, or nothing. */
	readonly holdout: boolean;
	/** Which key the floor would hash (§7.8); a vendor that buckets itself may follow it. */
	readonly identity: BucketBy;
	readonly meta?: Readonly<Record<string, unknown>>;
}
export type Answer =
	| string
	| boolean
	| {
			variant: string;
			value?: unknown;
			reason?: string;
			vendorId?: string;
			meta?: Record<string, unknown>;
	  };
export type Answers = Readonly<Record<string, Answer | undefined>>;

export interface AdapterIO {
	readonly event: RequestEvent;
	readonly signal: AbortSignal;
	cookie(name: string): string | undefined;
	once<R>(key: string, work: () => Promise<R>): Promise<R>;
}
export interface RecordIO {
	readonly event: RequestEvent;
	cookie(name: string): string | undefined;
	/** A Set-Cookie line on this answer (path default '/', `Secure` outside dev). The name must be
	 *  in the adapter's `cookies` (else `flags_record_cookie_unowned`, dev throws). */
	setCookie(
		name: string,
		value: string,
		opts: {
			maxAge: number;
			httpOnly?: boolean;
			sameSite?: 'lax' | 'strict' | 'none';
			path?: string;
		}
	): void;
}

export interface FlagEventBase {
	/** Stable across retries (#97): exposure = hash(edge-proved og-rid ?? chain id, instance, name) (#129, #135, F24); track = random at the call. */
	readonly id: string;
	readonly instance: string;
	readonly identity: { sub?: string; vid?: string };
	readonly at: number;
}
export type FlagEvent = ExposureEvent | TrackEvent;
export interface ExposureEvent extends FlagEventBase {
	readonly kind: 'exposure';
	readonly flag: string;
	readonly variant: string;
	readonly by: DecidedBy;
	readonly adapter?: string;
	/** The adapter's `reason` for its answer, as the decision has it. */
	readonly reason?: string;
	readonly vendorId?: string;
	readonly queryMeta?: Readonly<Record<string, unknown>>;
	readonly answerMeta?: Readonly<Record<string, unknown>>;
	readonly revision: number;
	/** Core's view (§2.6): kind, prefetch, status, path, served, the browser's view id if sent. */
	readonly view: Omit<View, 'request'>;
}
export interface TrackEvent extends FlagEventBase {
	readonly kind: 'track';
	readonly name: string;
	readonly value?: number;
	readonly props?: Readonly<Record<string, string | number | boolean>>;
	readonly assignments: Readonly<Record<string, string>>;
	readonly path: string;
	readonly viewId?: string;
}

export type FlagMetric =
	| {
			readonly kind: 'adapter';
			readonly adapter: string;
			readonly capability: 'decide' | 'context' | 'track' | 'catalog';
			readonly ms: number;
			readonly outcome: 'ok' | 'timeout' | 'failed' | 'skipped';
	  }
	| {
			readonly kind: 'chain';
			readonly decisions: number;
			readonly ms: number;
			readonly budgetSpent: boolean;
			readonly lookup: boolean;
	  }
	| { readonly kind: 'cookie'; readonly bytes: number; readonly entries: number }
	| {
			readonly kind: 'exposures';
			readonly flag: string;
			readonly revision: number;
			readonly counts: Readonly<Record<string, number>>;
	  };

export interface QaAs {
	/** Replaces every context adapter for the request. */
	readonly traits?: Readonly<Record<string, unknown>>;
	/** Forces holdout membership. */
	readonly holdout?: boolean;
	/** A fresh identity: no stored entries, a random key per link. */
	readonly fresh?: boolean;
}
export interface QaLinkOptions<I extends string> {
	readonly set?: readonly Forced<I>[];
	readonly as?: QaAs;
	/** Path of the link. Default: the event's path. */
	readonly path?: string;
	/** `'1h'`, `'24h'`, `'7d'`; at most 7 days. Default `'24h'`. */
	readonly ttl?: `${number}${'h' | 'd'}`;
}

export interface FlagInfo {
	readonly name: string;
	readonly vary: string;
	readonly kind: 'boolean' | 'variant' | 'experiment' | 'assignment';
	readonly variants: readonly string[];
	readonly revision: number;
	readonly sticky: boolean;
	readonly keep: Keep;
	readonly identity: BucketBy;
	readonly layer?: { readonly name: string; readonly lanes: readonly [number, number] };
	readonly schedule?: { readonly start?: number; readonly end?: number };
	readonly traffic?: number;
	/** The split's weights by variant, in hundredths of a percent (a weighted or rollout member):
	 *  what `checkSplit` compares a ramp by (§7.7). */
	readonly weights?: readonly number[];
	/** The holdouts in this member's scope, each by what declared it (the instance's id, or its
	 *  layer's name): what `checkSplit` says a raise of (§7.2, #114). */
	readonly holdouts?: readonly {
		readonly of: string;
		readonly pct: number;
		readonly revision: number;
	}[];
	readonly metrics?: readonly string[];
	readonly guardrails?: readonly string[];
	/** No adapter can decide it, it has no function and it is `identity: 'browser'`: decidable at an edge (§10.1). */
	readonly pure: boolean;
	readonly description?: string;
	readonly owner?: string;
}
export type { EdgeManifest };

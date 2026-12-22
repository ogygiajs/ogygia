/**
 * What a declaration is inside the package: one `Decl` per member, its layer, its program (§10.1)
 * and the floor (§5.3 step 5), with its trail (§17.1).
 *
 * @internal
 *
 * @packageDocumentation
 */
import { decide_program, pct, type PureBy } from './pure-core.ts';
import type { FlagProgram } from './pure.ts';
import type {
	BucketBy,
	DecidedBy,
	EvalContext,
	Handles,
	Keep,
	Query,
	StandardSchemaV1,
	Step
} from './types.ts';

/** How a member splits when nothing before the floor answered. */
export type Shape =
	| { readonly t: 'none' }
	| { readonly t: 'rollout'; readonly at: number }
	| { readonly t: 'target'; readonly fn: (c: EvalContext<never>) => boolean | undefined }
	| { readonly t: 'weights'; readonly w: readonly number[] };

/** A layer as declared: its lanes, salt, holdout and the ranges its members took. */
export interface LayerDecl {
	readonly name: string;
	readonly lanes: number;
	readonly revision: number;
	readonly identity: BucketBy;
	readonly holdout?: { readonly pct: number; readonly revision: number };
	readonly ranges: { name: string; from: number; to: number }[];
}

/** A declared member (or an assignment made for one request). */
export interface Decl {
	readonly instance: string;
	readonly name: string;
	readonly kind: 'boolean' | 'variant' | 'experiment' | 'assignment';
	readonly variants: readonly string[];
	readonly shape: Shape;
	readonly rule?: (c: EvalContext<never>) => string | undefined;
	readonly eligible?: (c: EvalContext<never>) => boolean | undefined;
	/** Percent, 0–100. */
	readonly traffic?: number;
	readonly schedule?: { readonly start?: number; readonly end?: number };
	readonly revision: number;
	readonly sticky: boolean;
	readonly identity: BucketBy;
	/** In the holdouts' scope (experiments and weights/rollout flags, §7.2). */
	readonly held_scope: boolean;
	readonly layer?: { readonly decl: LayerDecl; readonly from: number; readonly to: number };
	readonly metrics?: readonly string[];
	readonly guardrails?: readonly string[];
	readonly value?: StandardSchemaV1;
	readonly fallback?: unknown;
	readonly description?: string;
	readonly owner?: string;
	readonly meta?: Readonly<Record<string, unknown>>;
	/** The instance's holdout, when this member is in its scope. */
	readonly holdout?: { readonly pct: number; readonly revision: number };
	pure: boolean;
	why?: string;
	keep: Keep;
	program?: FlagProgram;
}

/** The largest program an edge takes (§10.1). */
export const PROGRAM_MAX_BYTES = 512;

/** A query for `d` (§4.1 `Query`). */
export function query_of(d: Decl, held: boolean): Query {
	const q: Query = {
		name: d.name,
		kind: d.kind,
		variants: d.variants,
		revision: d.revision,
		sticky: d.sticky,
		holdout: held,
		identity: d.identity,
		...(d.meta ? { meta: d.meta } : {})
	};
	return q;
}

/** The holdouts that apply to `d`, as program salts (§5.4). */
export function holdouts_of(d: Decl): { salt: string; pct: number }[] {
	const out: { salt: string; pct: number }[] = [];
	if (!d.held_scope) return out;
	if (d.holdout) out.push({ salt: `\0h${d.instance}~${d.holdout.revision}:`, pct: d.holdout.pct });
	const l = d.layer?.decl;
	if (l?.holdout) out.push({ salt: `\0h${l.name}~${l.holdout.revision}:`, pct: l.holdout.pct });
	return out;
}

/** The program of `d`: what an edge runs for it, and what origin runs when it is pure. */
export function program_of(d: Decl): FlagProgram {
	const holdouts = holdouts_of(d);
	const l = d.layer;
	const split: FlagProgram['split'] =
		d.shape.t === 'weights' ? { weights: d.shape.w } : { rollout: rollout_of(d.shape) };
	return {
		kind: 'flags',
		v: 1,
		name: d.name,
		variants: d.variants,
		split,
		revision: d.revision,
		...(d.traffic !== undefined && d.traffic < 100 ? { traffic: d.traffic } : {}),
		...(d.schedule ? { schedule: d.schedule } : {}),
		...(holdouts.length ? { holdouts } : {}),
		...(l
			? {
					lane: {
						salt: `\0l${l.decl.name}~${l.decl.revision}:`,
						lanes: l.decl.lanes,
						from: l.from,
						to: l.to
					}
				}
			: {}),
		sticky: d.sticky
	};
}

function rollout_of(shape: Shape): number {
	return shape.t === 'rollout' ? shape.at / 100 : 0;
}

/** Whether an adapter's `handles` could cover `name` (a function covers every name). */
export function covers(handles: Handles | undefined, name: string): boolean {
	if (handles === undefined || typeof handles === 'function') return true;
	if ('prefix' in handles) return name.startsWith(handles.prefix);
	return (handles as readonly string[]).includes(name);
}

/** Whether `d` is pure (§10.1), and why not. */
export function purity(
	d: Decl,
	vendor_handles: readonly (Handles | undefined)[]
): { pure: true } | { pure: false; why: string } {
	if (d.kind === 'assignment') return { pure: false, why: 'assignment' };
	// "An `identity: 'user'` member hashes `sub`, which no edge sees, so it is never pure."
	if (d.identity === 'user') return { pure: false, why: 'identity-user' };
	if (d.rule || d.eligible || d.shape.t === 'target') return { pure: false, why: 'function' };
	if (vendor_handles.some((h) => covers(h, d.name))) return { pure: false, why: 'adapter' };
	const bytes = new TextEncoder().encode(JSON.stringify(program_of(d))).length;
	if (bytes > PROGRAM_MAX_BYTES) return { pure: false, why: 'too-large' };
	return { pure: true };
}

/** A floor decision. */
export interface Floor {
	readonly variant: string;
	readonly by: DecidedBy;
}

/** What the floor reads of the chain. */
export interface FloorInput {
	readonly key: string;
	readonly now: number;
	/** `og-as` `holdout:1|0` (§16.1). */
	readonly held?: boolean;
	/** The evaluation context, for members with a function. */
	readonly ctx?: EvalContext<never>;
}

/** Whether `key` is held out of `d` (forced by `og-as` when given). */
export function is_held(d: Decl, key: string, forced: boolean | undefined): boolean {
	const holds = holdouts_of(d);
	if (holds.length === 0) return false;
	if (forced !== undefined) return forced;
	if (key === '') return false;
	return holds.some((h) => pct(`${h.salt}${key}`) < Math.round(h.pct * 100));
}

/** The floor (§5.3 step 5): pure members run `decidePure`'s code, the rest the same steps with
 *  their functions in place. Each step is appended to `trail` when one is kept. "Origin and the
 *  edge share one implementation: the floor calls the same `decidePure` for pure flags." "A
 *  visitor outside a member's lanes reads its control, whatever members the process has loaded." */
export function floor(d: Decl, input: FloorInput, trail: Step[] | null): Floor {
	const control = d.variants[0]!;
	const key = input.key;
	if (d.pure && d.program && input.held === undefined) {
		const r = decide_program(d.program, key, input.now);
		trail?.push(pure_step(r.by));
		const unsplit =
			d.shape.t === 'none' || (d.shape.t === 'weights' && d.shape.w.every((w) => w === 0));
		return {
			variant: r.variant,
			by: unsplit && (r.by === 'weights' || r.by === 'rollout') ? 'default' : r.by
		};
	}
	const holds = holdouts_of(d);
	if (holds.length) {
		if (input.held === undefined && key === '') return no_identity(control, trail, 'holdout');
		if (is_held(d, key, input.held)) {
			trail?.push({ rule: 'holdout', outcome: 'took' });
			return { variant: control, by: 'holdout' };
		}
		trail?.push({ rule: 'holdout', outcome: 'passed' });
	}
	const l = d.layer;
	if (l) {
		if (key === '') return no_identity(control, trail, 'layer');
		const salt = `\0l${l.decl.name}~${l.decl.revision}:${key}`;
		const lane = Math.floor((pct(salt) * l.decl.lanes) / 10000);
		const inside = lane >= l.from && lane < l.to;
		trail?.push({
			rule: 'layer',
			outcome: inside ? 'passed' : 'took',
			detail: `lane ${lane} ${inside ? 'in' : 'not in'} [${l.from}, ${l.to})`
		});
		if (!inside) return { variant: control, by: 'layer' };
	}
	const ctx = input.ctx;
	if (d.eligible && ctx) {
		const ok = d.eligible(ctx);
		trail?.push({ rule: 'eligibility', outcome: ok === true ? 'passed' : 'took' });
		if (ok !== true) return { variant: control, by: 'eligibility' };
	}
	if (d.shape.t === 'target' && ctx) {
		const on = d.shape.fn(ctx);
		trail?.push({ rule: 'target', outcome: on === undefined ? 'passed' : 'took' });
		if (on === undefined) return { variant: 'off', by: 'default' };
		return { variant: on ? 'on' : 'off', by: 'rule' };
	}
	if (d.rule && ctx) {
		const v = d.rule(ctx);
		const known = v !== undefined && d.variants.includes(v);
		trail?.push({ rule: 'rule', outcome: known ? 'took' : 'passed' });
		if (known) return { variant: v, by: 'rule' };
	}
	if (d.shape.t === 'none') return { variant: control, by: 'default' };
	if (d.shape.t === 'weights' && d.shape.w.every((w) => w === 0))
		return { variant: control, by: 'default' };
	if (d.traffic !== undefined && d.traffic < 100) {
		if (key === '') return no_identity(control, trail, 'traffic');
		// Its own salt: "raising traffic adds visitors without moving anyone already in".
		const at = pct(`\0t${d.name}~${d.revision}:${key}`);
		const line = Math.round(d.traffic * 100);
		trail?.push({
			rule: 'traffic',
			outcome: at >= line ? 'took' : 'passed',
			detail: `pct ${at} ${at >= line ? '≥' : '<'} ${line}`
		});
		if (at >= line) return { variant: control, by: 'traffic' };
	}
	if (key === '')
		return no_identity(control, trail, d.shape.t === 'rollout' ? 'rollout' : 'weights');
	const at = pct(`${d.name}~${d.revision}:${key}`);
	if (d.shape.t === 'rollout') {
		const on = at < d.shape.at;
		trail?.push({ rule: 'rollout', outcome: 'took', detail: `pct ${at} vs ${d.shape.at}` });
		return { variant: on ? d.variants[1]! : control, by: 'rollout' };
	}
	const variant = bucket(d.variants, d.shape.t === 'weights' ? d.shape.w : [], at);
	trail?.push({ rule: 'weights', outcome: 'took', detail: `pct ${at}` });
	return { variant, by: 'weights' };
}

/** The monotone bucket (§5.4): control from the bottom, the treatments from the top down. "Raising
 *  the last-declared treatment, or any treatment of a two-variant flag, moves visitors only from
 *  control into it". */
export function bucket(variants: readonly string[], w: readonly number[], at: number): string {
	if (at < w[0]!) return variants[0]!;
	let top = 10000;
	for (let i = 1; i < w.length; i++) {
		const bottom = top - w[i]!;
		if (at >= bottom) return variants[i]!;
		top = bottom;
	}
	return variants[0]!;
}

function no_identity(
	control: string,
	trail: Step[] | null,
	rule: 'holdout' | 'layer' | 'traffic' | 'weights' | 'rollout'
): Floor {
	trail?.push({ rule, outcome: 'took', detail: 'no identity' });
	return { variant: control, by: 'no-identity' };
}

function pure_step(by: PureBy): Step {
	if (by === 'no-identity') return { rule: 'weights', outcome: 'took', detail: 'no identity' };
	return { rule: by, outcome: 'took', detail: 'pure' };
}

/** Weights in percent to hundredths that sum to 10000 (the control takes the rounding), or all 0. */
export function hundredths(weights: readonly number[]): number[] | null {
	if (weights.some((w) => !Number.isFinite(w) || w < 0)) return null;
	const sum = weights.reduce((a, b) => a + b, 0);
	if (sum === 0) return weights.map(() => 0);
	const out = weights.map((w) => Math.floor((w * 10000) / sum));
	out[0]! += 10000 - out.reduce((a, b) => a + b, 0);
	return out;
}

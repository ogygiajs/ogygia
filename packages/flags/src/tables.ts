/**
 * The flags tables (§18): every finite choice the package makes, as `decisions()` so its tests walk
 * every row.
 *
 * @internal
 *
 * @packageDocumentation
 */
import { decisions, type Decisions } from '@ogygia/machine';
import type { DecidedBy } from './types.ts';

/** Every `by` (§4.1). */
export const BYS: readonly DecidedBy[] = [
	'override',
	'carried',
	'schedule',
	'adapter',
	'stored',
	'holdout',
	'layer',
	'eligibility',
	'rule',
	'traffic',
	'weights',
	'rollout',
	'default',
	'no-identity'
];

/** The `by`s a pure decision can have: the floor's hashed steps (§10.1). */
export const PURE_BYS: readonly DecidedBy[] = [
	'schedule',
	'holdout',
	'layer',
	'traffic',
	'weights',
	'rollout',
	'default',
	'no-identity'
];

/** The `by`s that never record: a visitor kept out is not assigned (§9.1). */
export const KEPT_OUT: readonly DecidedBy[] = [
	'override',
	'schedule',
	'holdout',
	'layer',
	'traffic',
	'eligibility',
	'no-identity'
];

/** Answer validity (§5.3): an adapter's answer for a query, by its form. */
export const ANSWER: Decisions<
	{
		kind: 'boolean' | 'variant' | 'experiment' | 'assignment';
		form: 'string' | 'boolean' | 'object' | 'other';
		in_set: boolean;
	},
	{ accept: boolean; code: 'flags_adapter_unknown_variant' | 'flags_adapter_failed' | null }
> = decisions({
	name: 'flags ANSWER',
	inputs: {
		kind: ['boolean', 'variant', 'experiment', 'assignment'] as const,
		form: ['string', 'boolean', 'object', 'other'] as const,
		in_set: [true, false] as const
	},
	refuse: (i) =>
		i.form === 'other' && i.in_set
			? 'an answer that is no string, boolean or object names no variant'
			: null,
	decide: (i) => {
		if (i.form === 'other') return { accept: false, code: 'flags_adapter_failed' };
		if (i.form === 'boolean' && i.kind !== 'boolean')
			return { accept: false, code: 'flags_adapter_unknown_variant' };
		if (!i.in_set) return { accept: false, code: 'flags_adapter_unknown_variant' };
		return { accept: true, code: null };
	}
});

/** Whether a decision is recomputable before a render (§5.8). */
export const RECOMPUTE: Decisions<
	{
		by: DecidedBy;
		kind: 'declared' | 'assignment';
		sticky: boolean;
		qa: boolean;
	},
	boolean
> = decisions({
	name: 'flags RECOMPUTE',
	inputs: {
		by: BYS,
		kind: ['declared', 'assignment'] as const,
		sticky: [true, false] as const,
		qa: [true, false] as const
	},
	refuse: (i) =>
		i.kind === 'assignment' && i.by === 'schedule' ? 'an assignment has no schedule' : null,
	decide: (i) => {
		if (i.by === 'override' || i.qa) return false;
		if (i.kind === 'assignment') return i.sticky;
		return true;
	}
});

/** Whether the answer writes a decision's `og-a` entry (§9.1). */
export const RECORD: Decisions<
	{
		sticky: boolean;
		pure: boolean;
		by: DecidedBy;
		chain: 'self' | 'forward' | 'stranger';
		changed: boolean;
		week_stale: boolean;
		answer_shared: boolean;
		near_idle: boolean;
	},
	boolean
> = decisions({
	name: 'flags RECORD',
	inputs: {
		sticky: [true, false] as const,
		pure: [true, false] as const,
		by: BYS,
		chain: ['self', 'forward', 'stranger'] as const,
		changed: [true, false] as const,
		week_stale: [true, false] as const,
		answer_shared: [true, false] as const,
		near_idle: [true, false] as const
	},
	refuse: (i) => {
		if (i.pure && !PURE_BYS.includes(i.by)) return 'a pure decision is made by the floor alone';
		if (i.changed && (i.week_stale || i.near_idle))
			return 'a changed or missing entry has no stamp to age';
		if (i.near_idle && !i.week_stale) return 'an entry near its idle limit is older than a week';
		return null;
	},
	decide: (i) =>
		i.sticky &&
		!i.pure &&
		!KEPT_OUT.includes(i.by) &&
		i.chain === 'self' &&
		(i.changed || (i.week_stale && (!i.answer_shared || i.near_idle)))
});

/** An OpenFeature evaluation as an answer (§4.2). */
export const OF_ANSWER: Decisions<
	{
		error: boolean;
		kind: 'boolean' | 'variant';
		value: 'boolean' | 'declared' | 'other';
		variant: 'declared' | 'other';
	},
	'none' | 'from-value' | 'from-variant' | 'unknown'
> = decisions({
	name: 'flags OF_ANSWER',
	inputs: {
		error: [true, false] as const,
		kind: ['boolean', 'variant'] as const,
		value: ['boolean', 'declared', 'other'] as const,
		variant: ['declared', 'other'] as const
	},
	decide: (i) => {
		if (i.error) return 'none';
		if (i.kind === 'boolean') return i.value === 'boolean' ? 'from-value' : 'unknown';
		if (i.value === 'declared') return 'from-value';
		if (i.variant === 'declared') return 'from-variant';
		return 'unknown';
	}
});

/** What a pushed change does (§6.5). */
export const CHANGED: Decisions<
	{ known: boolean; wired: boolean },
	{ evict: boolean; code: 'flags_change_unknown' | null }
> = decisions({
	name: 'flags CHANGED',
	inputs: {
		known: [true, false] as const,
		wired: [true, false] as const
	},
	decide: (i) => {
		if (!i.wired) return { evict: false, code: null };
		if (i.known) return { evict: true, code: null };
		return { evict: false, code: 'flags_change_unknown' };
	}
});

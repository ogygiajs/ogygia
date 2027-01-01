/**
 * A route's page-store policy (§3.3): `export const config = { postrender: { keep, fresh, forms } }`
 * on a Kit page or layout, or a router table's `config`. An invalid value throws in dev and is said
 * once per route in production, where the route keeps nothing (fail closed).
 *
 * @packageDocumentation
 */
import type { Freshness } from './types.ts';

export interface RoutePostrender {
	keep?: boolean | 'with-credentials';
	fresh?: Freshness;
	/** Which forms of the page are kept (§17.6). Default ['document']. */
	forms?: readonly ('document' | 'data' | 'answer')[];
}

/** A route's policy, read: whether it keeps, its freshness, its forms. */
export interface RoutePolicy {
	readonly route: 'off' | 'on' | 'with-credentials';
	readonly fresh: Freshness | undefined;
	readonly forms: readonly ('document' | 'data' | 'answer')[];
}

/** The forms a route keeps when it names none: the document. */
export const DEFAULT_FORMS: readonly ('document' | 'data' | 'answer')[] = Object.freeze([
	'document'
]);

const FORMS: ReadonlySet<string> = new Set(['document', 'data', 'answer']);
const FRESH_KEYS: ReadonlySet<string> = new Set(['ttl', 'swr', 'sie']);
const KEYS: ReadonlySet<string> = new Set(['keep', 'fresh', 'forms']);

/** Why `value` is not a route policy, or null. */
export function route_problem(value: unknown): string | null {
	if (value === undefined) return null;
	if (value === null || typeof value !== 'object' || Array.isArray(value))
		return 'it must be an object `{ keep, fresh, forms }`';
	for (const k of Object.keys(value)) if (!KEYS.has(k)) return `unknown key \`${k}\``;
	const v = value as Record<string, unknown>;
	if (v.keep !== undefined && typeof v.keep !== 'boolean' && v.keep !== 'with-credentials')
		return "`keep` must be true, false or 'with-credentials'";
	if (v.fresh !== undefined) {
		if (v.fresh === null || typeof v.fresh !== 'object') return '`fresh` must be an object';
		for (const [k, n] of Object.entries(v.fresh)) {
			if (!FRESH_KEYS.has(k)) return `unknown key \`fresh.${k}\``;
			if (typeof n !== 'number' || !Number.isFinite(n) || n < 0)
				return `\`fresh.${k}\` must be a number of seconds, 0 or more`;
		}
	}
	if (v.forms !== undefined) {
		if (!Array.isArray(v.forms) || v.forms.some((f) => typeof f !== 'string' || !FORMS.has(f)))
			return "`forms` must list 'document', 'data' or 'answer'";
	}
	return null;
}

/** The policy of a route whose config is `value` (already checked), with the app's default when
 *  the route says nothing. */
export function route_policy(value: unknown, routes: 'all' | 'opt-in'): RoutePolicy {
	const v = value as RoutePostrender | undefined;
	const keep = v?.keep ?? (v === undefined ? routes === 'all' : true);
	return {
		route: keep === 'with-credentials' ? 'with-credentials' : keep_on(keep),
		fresh: v?.fresh,
		forms: v?.forms ?? DEFAULT_FORMS
	};
}

const keep_on = (keep: boolean): 'on' | 'off' => (keep ? 'on' : 'off');

/** A route that keeps nothing (an invalid config in production). */
export const ROUTE_OFF: RoutePolicy = Object.freeze({
	route: 'off',
	fresh: undefined,
	forms: DEFAULT_FORMS
});

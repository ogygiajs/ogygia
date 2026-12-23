/**
 * Freshness, one table at every tier (§6): a leaf is fresh for `ttl`, may be served stale for `swr`
 * while one refresh replaces it, and for `sie` while renders of it fail; every bound is counted
 * from `read` (when the render read its data) and capped by `until` (`changesAt`).
 */
import { decisions, type Decisions } from '@ogygia/machine';
import { DEFAULT_SIE_SEC, DEFAULT_SWR_SEC, DEFAULT_TTL_SEC, TTL_MAX_SEC } from './defaults.ts';
import type { EdgeFreshness, EdgeGrant, Freshness, Life } from './types.ts';

export type Age = 'fresh' | 'swr' | 'sie' | 'dead';

export interface FreshInput {
	age: Age;
	render: 'none' | 'ok' | 'failed' | 'gone';
	refreshing: boolean;
	queue: 'room' | 'full';
}
export interface FreshPlan {
	serve: 'leaf' | 'stale-sie' | 'render';
	refresh: boolean;
	evict: boolean;
}

/** What a request does with a leaf of each age (§6.1). A 404/410 is an answer, not a failure: it
 *  evicts every leaf of the resource, so a later outage cannot bring a deleted page back. A leaf
 *  past `ttl` and inside `sie` is rendered as a miss; only a failed render serves it stale, with
 *  or without `swr`. */
export const FRESH: Decisions<FreshInput, FreshPlan> = decisions({
	name: 'postrender freshness',
	inputs: {
		age: ['fresh', 'swr', 'sie', 'dead'],
		render: ['none', 'ok', 'failed', 'gone'],
		refreshing: [false, true],
		queue: ['room', 'full']
	} as const,
	decide: (i): FreshPlan => {
		if (i.render === 'gone') return { serve: 'render', refresh: false, evict: true };
		if (i.age === 'fresh') return { serve: 'leaf', refresh: false, evict: false };
		if (i.age === 'swr')
			return { serve: 'leaf', refresh: !i.refreshing && i.queue === 'room', evict: false };
		if (i.age === 'sie' && i.render === 'failed')
			return { serve: 'stale-sie', refresh: false, evict: false };
		return { serve: 'render', refresh: false, evict: false };
	}
});

/** A leaf's age at `now` (ms), from `read` and capped by `until` (§6.1): no bound passes
 *  `changesAt` (`CappedByChange`). */
export function age_of(fresh: Required<Freshness>, read: number, until: number, now: number): Age {
	if (until - now <= 0) return 'dead';
	const a = (now - read) / 1000;
	if (a < fresh.ttl) return 'fresh';
	if (a < fresh.ttl + fresh.swr) return 'swr';
	if (a < fresh.ttl + fresh.swr + fresh.sie) return 'sie';
	return 'dead';
}

/** The windows of a life, one after another, so each is capped by what the earlier ones leave of
 *  `left` (seconds to `until`): no bound passes `changesAt` (`CappedByChange`). */
function capped(ttl: number, swr: number, sie: number, left: number): Life {
	const cap = (n: number, room: number) => Math.floor(Math.max(0, Math.min(n, room)));
	const t = cap(ttl, left);
	const s = cap(swr, left - t);
	return { ttl: t, swr: s, sie: cap(sie, left - t - s) };
}

/** What remains of a leaf's life at `now`, aged from `read` (§6.6): a tier that stores it can
 *  never extend a leaf's life. */
export function remaining(
	fresh: Required<Freshness>,
	read: number,
	until: number,
	now: number
): Life {
	const a = Math.max(0, (now - read) / 1000);
	const left = until === Infinity ? Infinity : Math.max(0, (until - now) / 1000);
	return capped(
		fresh.ttl - a,
		fresh.ttl + fresh.swr - Math.max(a, fresh.ttl),
		fresh.ttl + fresh.swr + fresh.sie - Math.max(a, fresh.ttl + fresh.swr),
		left
	);
}

/** The leaf's whole life, capped by what remains to `until` (for a reader that ages from `read`). */
export function absolute(fresh: Required<Freshness>, read: number, until: number): Life {
	const left = until === Infinity ? Infinity : Math.max(0, (until - read) / 1000);
	return capped(fresh.ttl, fresh.swr, fresh.sie, left);
}

/** The freshness a target is granted: all of it to one whose refreshes are marked; to any other no
 *  `swr` (an unmarked background refresh would count its visitor twice), its span served stale only
 *  if renders fail, so its stale-if-error ends where the leaf's does. */
export function granted_fresh(fresh: Required<Freshness>, marked: boolean): Required<Freshness> {
	return marked ? fresh : { ttl: fresh.ttl, swr: 0, sie: fresh.swr + fresh.sie };
}

/** The lifetime part of a target's grant, one kind per `caps.freshness` (§6.6, review-4 #123): a
 *  `'function'` target (it ages from `read`) gets the absolute life and `read`; any other gets what
 *  remains, of what `granted_fresh` grants it. */
export function grant_life<F extends EdgeFreshness>(
	freshness: F,
	swr: 'marked' | 'unmarked' | 'none',
	fresh: Required<Freshness>,
	read: number,
	until: number,
	now: number
): Pick<EdgeGrant<F>, 'aging' | 'life'> & { read?: number } {
	const marked = granted_fresh(fresh, swr === 'marked');
	if (freshness === 'function')
		return { aging: 'read', life: absolute(marked, read, until), read } as Pick<
			EdgeGrant<F>,
			'aging' | 'life'
		> & { read: number };
	return { aging: 'put', life: remaining(marked, read, until, now) } as Pick<
		EdgeGrant<F>,
		'aging' | 'life'
	>;
}

/** An app's freshness, narrowed by a route (§3.3): a route narrows `ttl` and `sie`, and sets `swr`
 *  freely; `ttl` is clamped to [1, `TTL_MAX_SEC`]. `clamped`: the ttl given was out of range (said
 *  in dev by the caller). */
export function resolve_fresh(
	app: Freshness | undefined,
	route: Freshness | undefined
): { fresh: Required<Freshness>; clamped: boolean } {
	const whole = (n: number | undefined, d: number) =>
		typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.floor(n)) : d;
	let ttl = whole(app?.ttl, DEFAULT_TTL_SEC);
	let sie = whole(app?.sie, DEFAULT_SIE_SEC);
	if (route?.ttl !== undefined) ttl = Math.min(ttl, whole(route.ttl, ttl));
	if (route?.sie !== undefined) sie = Math.min(sie, whole(route.sie, sie));
	const swr = whole(route?.swr ?? app?.swr, DEFAULT_SWR_SEC);
	const clamped = ttl < 1 || ttl > TTL_MAX_SEC;
	return { fresh: { ttl: Math.min(TTL_MAX_SEC, Math.max(1, ttl)), swr, sie }, clamped };
}

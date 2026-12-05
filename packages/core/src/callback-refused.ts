import { OgygiaError } from './messages/island.ts';

/** `function_prop_cannot_cross`, carrying its `where` and `reason` so a caller that knows the
 *  island can name it (props-wire.ts). */
export function callback_refused(
	where: string,
	reason: string
): Error & { code: string; where: string; reason: string } {
	return Object.assign(new OgygiaError('function_prop_cannot_cross', { where, reason }), {
		where,
		reason
	});
}

/** `store_method_cannot_cross`: an unregistered store with a method of its own, named by
 *  `method`, carrying its `where` so a caller that knows the island can name it. */
export function store_refused(
	where: string,
	method: string
): Error & { code: string; where: string; method: string } {
	return Object.assign(new OgygiaError('store_method_cannot_cross', { where, method }), {
		where,
		method
	});
}

const REFUSALS: ReadonlySet<unknown> = new Set([
	'function_prop_cannot_cross',
	'store_method_cannot_cross'
]);

/** The refusal `e` again, placed at `slot` of `owner` (`island X`, `` prop `k` ``), in its own
 *  words: a store keeps its method, a callback its reason. */
export function refused_at(e: unknown, owner: string, slot: string): Error {
	const r = e as { code?: unknown; method?: string; reason?: string };
	return r.code === 'store_method_cannot_cross'
		? store_refused(`${owner}: ${slot}`, r.method ?? '')
		: callback_refused(`${owner}: a function inside ${slot}`, r.reason ?? '');
}

/** The key of `values` whose value `probe` refuses, when `e` is such a refusal. */
export function refused_key(
	e: unknown,
	values: unknown,
	probe: (value: unknown) => unknown
): string | undefined {
	if (!REFUSALS.has((e as { code?: unknown }).code)) return undefined;
	if (!values || typeof values !== 'object') return undefined;
	for (const k of Object.keys(values))
		try {
			probe((values as Record<string, unknown>)[k]);
		} catch (inner) {
			if (REFUSALS.has((inner as { code?: unknown }).code)) return k;
		}
	return undefined;
}

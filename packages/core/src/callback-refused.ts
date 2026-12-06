import { OgygiaError } from './messages/island.ts';

/** Where a refused value was going: an island (the default) or a region's endpoint. */
export type RefusedTo = 'region' | undefined;

/** `function_prop_cannot_cross`, carrying its `where` and `reason` so a caller that knows the
 *  island can name it (props-wire.ts). */
export function callback_refused(
	where: string,
	reason: string,
	to?: RefusedTo
): Error & { code: string; where: string; reason: string; to: RefusedTo } {
	return Object.assign(new OgygiaError('function_prop_cannot_cross', { where, reason, to }), {
		where,
		reason,
		to
	});
}

/** `store_method_cannot_cross`: an unregistered store with a method of its own, named by
 *  `method`, carrying its `where` so a caller that knows the island can name it. */
export function store_refused(
	where: string,
	method: string,
	to?: RefusedTo,
	accessor?: boolean
): Error & { code: string; where: string; method: string; to: RefusedTo; accessor?: boolean } {
	return Object.assign(
		new OgygiaError('store_method_cannot_cross', { where, method, to, accessor }),
		{ where, method, to, accessor }
	);
}

const REFUSALS: ReadonlySet<unknown> = new Set([
	'function_prop_cannot_cross',
	'store_method_cannot_cross'
]);

/** Whether `e` is a refusal of a callback or of a store's method. */
export function is_refusal(e: unknown): boolean {
	return REFUSALS.has((e as { code?: unknown } | null)?.code);
}

/** `e` placed at the key of `values` that holds what was refused (`slot(key)` of `owner`), or `e`
 *  as it is when it is no refusal or no key holds it. */
export function place_refusal(
	e: unknown,
	values: unknown,
	owner: string,
	slot: (key: string) => string,
	probe: (value: unknown) => unknown,
	to?: RefusedTo
): unknown {
	const key = refused_key(e, values, probe);
	if (key === undefined) return e;
	const whole = typeof (values as Record<string, unknown>)[key] === 'function';
	return refused_at(e, owner, slot(key), whole, to);
}

/** The refusal `e` again, placed at `slot` of `owner` (`island X`, `` prop `k` ``), in its own
 *  words: a store keeps its method, a callback its reason. `whole` says the slot's value is itself
 *  the function, not a value with one inside it. */
export function refused_at(
	e: unknown,
	owner: string,
	slot: string,
	whole = false,
	to?: RefusedTo
): Error & { where: string } {
	const r = e as {
		code?: unknown;
		method?: string;
		reason?: string;
		to?: RefusedTo;
		accessor?: boolean;
	};
	const where =
		r.code === 'store_method_cannot_cross' || whole
			? `${owner}: ${slot}`
			: `${owner}: a function inside ${slot}`;
	return r.code === 'store_method_cannot_cross'
		? store_refused(where, r.method ?? '', to ?? r.to, r.accessor)
		: callback_refused(where, r.reason ?? '', to ?? r.to);
}

/** The refusal `e` again, its `where` kept and `context` added after it. */
export function refused_within(e: unknown, context: string): Error {
	const r = e as {
		code?: unknown;
		where?: string;
		method?: string;
		reason?: string;
		to?: RefusedTo;
		accessor?: boolean;
	};
	const where = `${r.where ?? ''}, in ${context}`;
	return r.code === 'store_method_cannot_cross'
		? store_refused(where, r.method ?? '', r.to, r.accessor)
		: callback_refused(where, r.reason ?? '', r.to);
}

/** The key of `values` whose value `probe` refuses, when `e` is such a refusal. */
export function refused_key(
	e: unknown,
	values: unknown,
	probe: (value: unknown) => unknown
): string | undefined {
	if (!is_refusal(e)) return undefined;
	if (!values || typeof values !== 'object') return undefined;
	for (const k of Object.keys(values))
		try {
			probe((values as Record<string, unknown>)[k]);
		} catch (inner) {
			if (is_refusal(inner)) return k;
		}
	return undefined;
}

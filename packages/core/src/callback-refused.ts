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

/** The key of `values` whose value `probe` refuses as a callback, when `e` is that refusal. */
export function refused_key(
	e: unknown,
	values: unknown,
	probe: (value: unknown) => unknown
): string | undefined {
	if ((e as { code?: unknown }).code !== 'function_prop_cannot_cross') return undefined;
	if (!values || typeof values !== 'object') return undefined;
	for (const k of Object.keys(values))
		try {
			probe((values as Record<string, unknown>)[k]);
		} catch (inner) {
			if ((inner as { code?: unknown }).code === 'function_prop_cannot_cross') return k;
		}
	return undefined;
}

/**
 * The page each ogygia message code has, `https://ogygiajs.dev/e/<code>`. A reader that recognizes
 * an ogygia message in console output matches on it.
 */
export const MESSAGE_PAGES = 'https://ogygiajs.dev/e/';

/**
 * A code's link with its arguments, `https://ogygiajs.dev/e/<code>?<args>`: the end of every
 * message line (./messages.ts). An argument with no value is left out; each value is cut to 300
 * characters.
 */
export function code_link(code: string, a?: unknown): string {
	let query = '';
	if (a && typeof a === 'object') {
		const params = new URLSearchParams();
		for (const name in a) {
			const value = (a as Record<string, unknown>)[name];
			if (value != null && value !== '') params.set(name, String(value).slice(0, 300));
		}
		query = params.toString();
	}
	return `${MESSAGE_PAGES}${code}${query ? `?${query}` : ''}`;
}

/** A code's line without its wording, `[ogygia] <link>`: what a production build prints, and what
 *  code that cannot reach `OgygiaError` throws. */
export function code_line(code: string, a?: unknown): string {
	return `[ogygia] ${code_link(code, a)}`;
}

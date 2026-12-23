/**
 * An edge half's first step (§7.2, §7.7): every inbound `og-*` header goes, so a client cannot
 * choose a key, a kind or a bypass; then the declared tracking parameters go, before keying and
 * forwarding. Never every unlisted parameter: a search page reads `?q=` without keeping it.
 *
 * @packageDocumentation
 */

/** Whether `name` is covered by one strip pattern (`utm_*` is a prefix). */
export function strip_matches(patterns: readonly string[], name: string): boolean {
	return patterns.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p));
}

/** `query` without the parameters `patterns` cover. */
export function strip_query(query: URLSearchParams, patterns: readonly string[]): URLSearchParams {
	const out = new URLSearchParams();
	for (const [k, v] of query) if (!strip_matches(patterns, k)) out.append(k, v);
	return out;
}

/** Whether a header name is one of postrender's own (`og-*`), never trusted from a client. */
export const is_og_header = (name: string): boolean => name.toLowerCase().startsWith('og-');

/** A Fetch API request with no inbound `og-*` header and no stripped parameter. */
export function stripInbound(request: Request, patterns: readonly string[]): Request {
	const url = new URL(request.url);
	const query = strip_query(url.searchParams, patterns);
	url.search = query.toString();
	const headers = new Headers();
	for (const [k, v] of request.headers) if (!is_og_header(k)) headers.append(k, v);
	return new Request(url, {
		method: request.method,
		headers,
		body: request.body,
		redirect: 'manual',
		...duplex(request)
	});
}

// @why Node and Workers rebuild a request with a body only when it says `duplex: 'half'` (test: test/comments-a-edge.test.ts › an inbound request with a body keeps its body once its og- headers are stripped)
const duplex = (request: Request): Record<string, string> =>
	request.body === null ? {} : { duplex: 'half' };

/** The overlap between an edge's strip list and the app's listed query parameters (§7.7): a
 *  non-empty answer refuses that request's grant (`strip_conflict`). */
export function strip_overlap(patterns: readonly string[], listed: readonly string[]): string[] {
	return listed.filter((name) => strip_matches(patterns, name));
}

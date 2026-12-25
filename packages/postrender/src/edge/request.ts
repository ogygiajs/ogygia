/**
 * An `EdgeRequest` over a request's parts, the cookie header rewritten with a minted id, and the
 * fields a record reads: the pieces every edge half builds from its own platform's request.
 *
 * @packageDocumentation
 */
import { VID_COOKIE } from '@ogygia/core/edge-cookie';
import { resourceKey, store_key } from './key.ts';
import type { EdgeRequest, EdgeWalk } from './walk.ts';

/** The cookies of one `cookie` header, first value of a name winning (as core reads them). */
export function parse_cookies(header: string | null | undefined): Map<string, string> {
	const out = new Map<string, string>();
	if (!header) return out;
	for (const part of header.split(';')) {
		const eq = part.indexOf('=');
		if (eq <= 0) continue;
		const name = part.slice(0, eq).trim();
		if (!out.has(name)) out.set(name, part.slice(eq + 1).trim());
	}
	return out;
}

/** An `EdgeRequest` from a host, a URL path and query (already stripped), and a header reader. */
export function edge_request(
	host: string,
	path: string,
	query: URLSearchParams,
	header: (name: string) => string | undefined
): EdgeRequest {
	const cookies = parse_cookies(header('cookie'));
	return {
		host,
		path: store_key(path),
		resource: resourceKey(path, query),
		cookie: (name) => cookies.get(name),
		header: (name) => header(name.toLowerCase())
	};
}

/** An `EdgeRequest` of a Fetch API request (Cloudflare, the emulator). */
export function fetch_edge_request(request: Request): EdgeRequest {
	const url = new URL(request.url);
	return edge_request(
		url.host,
		url.pathname,
		url.searchParams,
		(n) => request.headers.get(n) ?? undefined
	);
}

/** The cookie header with `name=value` in place of any sent one, or appended. */
export function cookie_with(
	header: string | null | undefined,
	name: string,
	value: string
): string {
	const kept = (header ?? '')
		.split(';')
		.map((p) => p.trim())
		.filter((p) => p !== '' && p.slice(0, p.indexOf('=')).trim() !== name);
	return [...kept, `${name}=${value}`].join('; ');
}

/** The cookie header origin gets after the walk: with the id it minted, so origin treats the
 *  request as a returning visitor and persists nothing for it (`EdgeMintNotPersisted`). */
export function walk_cookie(
	header: string | null | undefined,
	w: EdgeWalk | null
): string | undefined {
	if (w?.vid?.minted) return cookie_with(header, VID_COOKIE, w.vid.value);
	return header ?? undefined;
}

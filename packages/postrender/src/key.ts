const ESCAPE_G = /%([0-9a-f]{2})/gi;
const UNRESERVED_RE = /^[A-Za-z0-9\-._~]$/;
const LONE_PERCENT_G = /%(?![0-9a-f]{2})/gi;
const PATH_ENCODED_G = /["#<>?`{}]|[^!-~]+/gu;

/**
 * The store key of a path: the path as the URL carries it, still encoded, in one spelling. An
 * escape of an unreserved character is decoded (`%7E` is `~`) and every other escape is written in
 * upper case, so `%2f` and `%2F` are one key and `a%2Fb` never meets `a/b`, which Kit routes
 * elsewhere. A path given decoded (`/fr/é`, from `invalidate`) is encoded as a URL encodes it, so
 * it names the same page. The trailing slash is kept: `/fr/fr/` and `/fr/fr` are different documents.
 */
export function store_key(path: string): string {
	return path
		.replace(LONE_PERCENT_G, '%25')
		.replace(PATH_ENCODED_G, (c) => encodeURIComponent(c.toWellFormed()))
		.replace(ESCAPE_G, (escape, hex: string) => {
			const c = String.fromCharCode(parseInt(hex, 16));
			return UNRESERVED_RE.test(c) ? c : escape.toUpperCase();
		});
}

/** Whether `key` is in the subtree of a normalized prefix: the prefix itself or a page under it
 *  (`/fr/fr` holds `/fr/fr` and `/fr/fr/x`, never `/fr/fright`). */
export function in_subtree(key: string, normalized: string): boolean {
	return key === normalized || key.startsWith(subtree_prefix(normalized));
}

/** How many leading path segments become edge prefix tags (`p:/fr`, `p:/fr/fr`, `p:/fr/fr/x`).
 *  Depth-capped so tag counts stay bounded on deep trees; a purge deeper than the cap falls back
 *  to origin eviction + edge TTL. Shared by the akamai adapter and its emulator personality. */
export const PREFIX_TAG_DEPTH = 3;

/** Normalize a prefix filter: leading slash enforced, trailing slash stripped (except root). */
export function normalize_prefix(prefix: string): string {
	let p = prefix.startsWith('/') ? prefix : `/${prefix}`;
	while (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
	return p;
}

/** The key prefix a normalized prefix's SUBTREE shares: `/fr/fr` → `/fr/fr/` (never `/fr/fright`),
 *  and the root `/` → `/` itself (every key; `'/' + '/'` would match nothing). */
export function subtree_prefix(normalized: string): string {
	return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

/** The depth-capped prefix list for a pathname — the edge tag vocabulary for this response. The
 *  root `/` holds every page, so `purgeWhere({ prefix: '/' })` reaches them all. */
export function prefix_tags(pathname: string): string[] {
	const segs = pathname.split('/').filter(Boolean);
	const out: string[] = ['/'];
	for (let i = 1; i <= Math.min(segs.length, PREFIX_TAG_DEPTH); i++) {
		out.push(`/${segs.slice(0, i).join('/')}`);
	}
	return out;
}

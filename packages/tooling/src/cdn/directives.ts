/**
 * How a fake CDN reads an answer's cache headers. Written apart from ogygia's own readers on
 * purpose: a fake that shared them could not catch them being wrong.
 *
 * @packageDocumentation
 */

/** What an answer tells a shared cache. */
export interface Directives {
	/** the header that was read, or null when the answer says nothing */
	readonly from: string | null;
	readonly public: boolean;
	readonly private: boolean;
	readonly no_store: boolean;
	readonly no_cache: boolean;
	readonly must_revalidate: boolean;
	/** seconds, or null when not said */
	readonly s_maxage: number | null;
	readonly max_age: number | null;
	readonly stale_while_revalidate: number;
	readonly stale_if_error: number;
}

const CACHING: ReadonlySet<string> = new Set([
	'public',
	'private',
	'no-store',
	'no-cache',
	'max-age',
	's-maxage',
	'must-revalidate',
	'proxy-revalidate',
	'stale-while-revalidate',
	'stale-if-error'
]);

function parse(value: string): Map<string, string> {
	const out = new Map<string, string>();
	for (const part of value.toLowerCase().split(',')) {
		const eq = part.indexOf('=');
		const name = (eq === -1 ? part : part.slice(0, eq)).trim();
		if (name !== '') out.set(name, eq === -1 ? '' : part.slice(eq + 1).replaceAll(/["\s]/g, ''));
	}
	return out;
}

const seconds = (raw: string | undefined): number | null =>
	raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : null;

/**
 * The directives a cache obeys: those of the first of its `targeted` headers that says anything
 * about caching (RFC 9213: a targeted header replaces `cache-control` whole), else
 * `cache-control`'s. A `surrogate-control` that only announces ESI says nothing about caching.
 */
export function read_directives(headers: Headers, targeted: readonly string[]): Directives {
	let from: string | null = null;
	let found = new Map<string, string>();
	for (const name of [...targeted, 'cache-control']) {
		const value = headers.get(name);
		if (value === null) continue;
		const parsed = parse(value);
		if (![...parsed.keys()].some((k) => CACHING.has(k))) continue;
		from = name;
		found = parsed;
		break;
	}
	return {
		from,
		public: found.has('public'),
		private: found.has('private'),
		no_store: found.has('no-store'),
		no_cache: found.has('no-cache'),
		must_revalidate: found.has('must-revalidate') || found.has('proxy-revalidate'),
		s_maxage: seconds(found.get('s-maxage')),
		max_age: seconds(found.get('max-age')),
		stale_while_revalidate: seconds(found.get('stale-while-revalidate')) ?? 0,
		stale_if_error: seconds(found.get('stale-if-error')) ?? 0
	};
}

/** Does an `If-None-Match` value name `etag`? Weak comparison (RFC 9110 §13.1.2). */
export function etag_matches(if_none_match: string, etag: string): boolean {
	const bare = (tag: string): string => tag.trim().replace(/^W\//, '');
	return (
		if_none_match.trim() === '*' || if_none_match.split(',').some((tag) => bare(tag) === bare(etag))
	);
}

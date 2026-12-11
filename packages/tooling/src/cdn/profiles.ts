/**
 * The CDNs a test can put in front of an origin. Each profile is a MODEL of what matters to ogygia
 * (what is stored, under which key, for how long, who may get it), not a certification of a vendor:
 * a real CDN's behavior also depends on how it is configured.
 *
 * @packageDocumentation
 */

/** How one shared cache behaves. */
export interface Profile {
	readonly name: string;
	/** keeps anything at all (`false`: every request reaches the origin) */
	readonly stores: boolean;
	/** response headers this cache obeys instead of `cache-control`, first that says anything wins */
	readonly targeted: readonly string[];
	/** the request headers an answer's `Vary` names are part of its key */
	readonly vary: boolean;
	/** the query string is part of the key */
	readonly query: boolean;
	/** a "cache everything" rule: every GET is kept this many seconds, whatever the answer says */
	readonly force_ttl: number | null;
	/** serves stale copies by `stale-while-revalidate` and `stale-if-error` */
	readonly stale: boolean;
	/** concurrent misses of one key wait for the first one's answer, when it may be shared */
	readonly collapse: boolean;
	/** assembles `<esi:include>` in answers whose `Surrogate-Control` announces ESI */
	readonly esi: boolean;
	/** the response header whose comma list a tag purge matches, or null (no tag purge) */
	readonly tags: string | null;
}

const RFC: Profile = {
	name: 'rfc',
	stores: true,
	targeted: ['cdn-cache-control'],
	vary: true,
	query: true,
	force_ttl: null,
	stale: true,
	collapse: false,
	esi: false,
	tags: null
};

export type ProfileName = 'none' | 'rfc' | 'akamai' | 'cloudfront' | 'cloudflare' | 'hostile';

export const PROFILES: Readonly<Record<ProfileName, Profile>> = {
	/** no CDN: the reference every other profile's answers are judged against */
	none: { ...RFC, name: 'none', stores: false },
	/** a shared cache by the book: RFC 9111, RFC 9213 (`CDN-Cache-Control`), RFC 5861 (stale) */
	rfc: RFC,
	/** `Surrogate-Control` first, `Edge-Cache-Tag` purge, request collapsing, ESI */
	akamai: {
		...RFC,
		name: 'akamai',
		targeted: ['surrogate-control'],
		collapse: true,
		esi: true,
		tags: 'edge-cache-tag'
	},
	/** `Cache-Control` only, no tag purge, request collapsing, ESI tags pass through */
	cloudfront: { ...RFC, name: 'cloudfront', targeted: [], collapse: true },
	/** its own and the standard targeted headers, `Cache-Tag` purge, `Vary` NOT in the key */
	cloudflare: {
		...RFC,
		name: 'cloudflare',
		targeted: ['cloudflare-cdn-cache-control', 'cdn-cache-control'],
		vary: false,
		collapse: true,
		tags: 'cache-tag'
	},
	/** a badly set up CDN: caches everything for an hour, ignores `Vary` and the query string */
	hostile: {
		...RFC,
		name: 'hostile',
		targeted: [],
		vary: false,
		query: false,
		force_ttl: 3600,
		collapse: true
	}
};

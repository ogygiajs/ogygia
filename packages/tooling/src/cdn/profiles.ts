/**
 * The CDNs a test can put in front of an origin. Each profile is a MODEL of what matters to ogygia
 * (what is stored, under which key, for how long, who may get it), not a certification of a vendor:
 * a real CDN's behavior also depends on how it is configured. A value marked UNVERIFIED is one no
 * vendor page settles; the release checklist (postrender spec §24.5) checks it on a real CDN.
 *
 * @packageDocumentation
 */

/**
 * What forms the cache key beyond the URL: `headers`, request headers (a CloudFront cache policy's
 * `HeadersConfig`); `variable`, a variable the edge runtime sets and the key includes (Akamai's
 * `includeVariable`); or `'function'`, the edge function's own keys (the Cloudflare Cache API: the
 * function puts and matches).
 */
export type CacheKey =
	| { readonly headers: readonly string[] }
	| { readonly variable: string }
	| 'function';

/** Which tags a cache keeps on an object. A tag out of the alphabet or past `maxTagBytes` is dropped
 *  silently, and tags past `max` are not kept, as the real CDN would. */
export interface TagRules {
	readonly max: number;
	readonly maxTagBytes: number;
	readonly alphabet: RegExp;
	/** `false`: a purge of `News` reaches a copy tagged `news` */
	readonly caseSensitive: boolean;
}

/** The log lines a CDN writes per request, as its own log pipeline delivers them. */
export interface LogProfile {
	readonly format: 'workers-trace' | 'http-requests' | 'cloudfront-rt' | 'datastream';
	/** the function's own subrequests are logged as records of their own */
	readonly subrequests: boolean;
	/** the share of lines the pipeline loses */
	readonly lossRate: number;
}

/** How one shared cache behaves. */
export interface Profile {
	readonly name: string;
	/** keeps anything at all (`false`: every request reaches the origin) */
	readonly stores: boolean;
	/** response headers this cache obeys instead of `cache-control`, first that says anything wins */
	readonly targeted: readonly string[];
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
	/** what forms the key beyond the URL */
	readonly key: CacheKey;
	/** the tags kept per object, or null (no tag rules: every tag in `tags` is kept) */
	readonly tagRules: TagRules | null;
	/** the runtime an edge half runs in (`none`: this cache runs no code) */
	readonly runtime: 'none' | 'workers' | 'edgeworkers' | 'cloudfront' | 'vcl';
	/** the runtime's limits an emulator enforces, by name (sub-requests per handler, network calls,
	 *  code size) */
	readonly limits: Readonly<Record<string, number>>;
	/** an ESI include runs the edge function again */
	readonly esiRunsFunction: boolean;
	/** the viewer-response function sees the headers the viewer-request function set (CloudFront:
	 *  UNVERIFIABLE, so both are tested) */
	readonly responseSeesRequestChanges: boolean;
	/** what a non-encoding `Vary` does: one copy per value of the named request headers, nothing
	 *  (one copy for everyone), or no copy at all */
	readonly varyMode: 'honours' | 'ignores' | 'refuses';
	/** a URL-keyed cache between this edge and the origin (the two-tier profile) */
	readonly innerTier?: 'rfc' | 'hostile';
	/** the CDN's typical time from an accepted purge to the copies being gone */
	readonly purgeLatencyMs: number;
	/** the log lines it writes per request, or null (it writes none a receiver reads) */
	readonly logs: LogProfile | null;
	/** how the edge reaches the origin: mutual TLS to the origin's socket, a TLS-terminating proxy
	 *  in front of it that sets the proof header, or also a path that skips the edge (`bypass`) */
	readonly tls: 'socket' | 'proxy' | 'bypass';
}

const RFC: Profile = {
	name: 'rfc',
	stores: true,
	targeted: ['cdn-cache-control'],
	query: true,
	force_ttl: null,
	stale: true,
	collapse: false,
	esi: false,
	tags: null,
	key: { headers: [] },
	tagRules: null,
	runtime: 'none',
	limits: {},
	esiRunsFunction: false,
	responseSeesRequestChanges: true,
	varyMode: 'honours',
	purgeLatencyMs: 0,
	logs: null,
	tls: 'socket'
};

// @why Akamai's Edge-Cache-Tag alphabet is letters, digits and !#$%&'+./^_|~- (no colon, no space) (test: test/cdn.test.ts › a tag out of the profile’s rules is dropped silently, so its purge reaches nothing)
const AKAMAI_TAG_RE = /^[A-Za-z0-9!#$%&'+./^_|~-]+$/;
// @why Cloudflare and CloudFront tags are what a header list can carry, printable ASCII with no comma or space (UNVERIFIED beyond that) (test: test/cdn.test.ts › cloudflare and cloudfront keep any printable ASCII tag, colons included, and drop one with a byte outside it)
const PRINTABLE_TAG_RE = /^[\x21-\x2b\x2d-\x7e]+$/;

export type ProfileName =
	| 'none'
	| 'rfc'
	| 'akamai'
	| 'cloudfront'
	| 'cloudflare'
	| 'cloudflare-workers-cache'
	| 'vcl'
	| 'two-tier'
	| 'hostile';

const CLOUDFLARE: Profile = {
	...RFC,
	name: 'cloudflare',
	targeted: ['cloudflare-cdn-cache-control', 'cdn-cache-control'],
	collapse: true,
	tags: 'cache-tag',
	key: 'function',
	// @why Cloudflare keeps 1,000 tags of 1,024 bytes (postrender spec §8.4) and purges them case-insensitively (UNVERIFIED) (test: test/cdn.test.ts › %s keeps the first %i tags of an object, each up to %i bytes)
	tagRules: { max: 1000, maxTagBytes: 1024, alphabet: PRINTABLE_TAG_RE, caseSensitive: false },
	runtime: 'workers',
	// @why Workers' Cache API calls and fetch() subrequests share one per-request quota, 50 on Free (postrender spec §22) (test: test/cdn.test.ts › each edge runtime carries the limits its vendor sets, and only Workers runs again on an ESI include)
	limits: { requestBudget: 50 },
	esiRunsFunction: true,
	varyMode: 'ignores',
	purgeLatencyMs: 5_000,
	// @why Workers logs the Worker's record, and the Cache API's own subrequest records beside it (postrender spec §17.9) (test: test/cdn.test.ts › a profile with an edge runtime writes the log lines its CDN does)
	logs: { format: 'workers-trace', subrequests: true, lossRate: 0 }
};

const CLOUDFRONT: Profile = {
	...RFC,
	name: 'cloudfront',
	targeted: [],
	collapse: true,
	// @why CloudFront has no tag header of its own: the distribution names one (`cloudfront({ tagHeader })`), here the postrender spec's (§11.2) (test: test/cdn.test.ts › %s purges by the tags in %s)
	tags: 'x-og-cache-tag',
	key: { headers: ['og-key'] },
	// @why CloudFront keeps 50 tags of 256 characters, 8 KB in all (postrender spec §8.4; the alphabet is UNVERIFIED) (test: test/cdn.test.ts › %s keeps the first %i tags of an object, each up to %i bytes)
	tagRules: { max: 50, maxTagBytes: 256, alphabet: PRINTABLE_TAG_RE, caseSensitive: true },
	runtime: 'cloudfront',
	// @why CloudFront Functions make one network call per function, in 10 KB of code (postrender spec §24.2) (test: test/cdn.test.ts › each edge runtime carries the limits its vendor sets, and only Workers runs again on an ESI include)
	limits: { networkCalls: 1, codeBytes: 10_240 },
	purgeLatencyMs: 60_000,
	logs: { format: 'cloudfront-rt', subrequests: false, lossRate: 0 }
};

export const PROFILES: Readonly<Record<ProfileName, Profile>> = {
	/** no CDN: the reference every other profile's answers are judged against */
	none: { ...RFC, name: 'none', stores: false },
	/** a shared cache by the book: RFC 9111, RFC 9213 (`CDN-Cache-Control`), RFC 5861 (stale) */
	rfc: RFC,
	/** `Edge-Control` first, `Edge-Cache-Tag` purge, request collapsing, ESI; no object with a
	 *  `Vary` is kept (so the property removes `Vary`, postrender spec §8.2 requirement 8) */
	akamai: {
		...RFC,
		name: 'akamai',
		targeted: ['edge-control'],
		collapse: true,
		esi: true,
		tags: 'edge-cache-tag',
		key: { variable: 'PMUSER_OG_KEY' },
		// @why Akamai keeps 128 tags of 128 characters (postrender spec §8.4) and purges them case-sensitively (UNVERIFIED) (test: test/cdn.test.ts › akamai keeps the first 128 tags of an object, and no tag past 128 bytes)
		tagRules: { max: 128, maxTagBytes: 128, alphabet: AKAMAI_TAG_RE, caseSensitive: true },
		runtime: 'edgeworkers',
		// @why EdgeWorkers allow these sub-requests per handler, by resource tier (postrender spec §22) (test: test/cdn.test.ts › each edge runtime carries the limits its vendor sets, and only Workers runs again on an ESI include)
		limits: { 'subrequests.basic': 2, 'subrequests.dynamic': 4, 'subrequests.enterprise': 10 },
		// @why EdgeWorkers run on ESI fragments only with PMUSER_ENABLE_EW_ESI_FRAG (postrender spec §8.4) (test: test/cdn.test.ts › each edge runtime carries the limits its vendor sets, and only Workers runs again on an ESI include)
		esiRunsFunction: false,
		varyMode: 'refuses',
		purgeLatencyMs: 5_000,
		logs: { format: 'datastream', subrequests: false, lossRate: 0 }
	},
	/** `Cache-Control` only, keyed on the cache policy's `og-key`, tag invalidation by the
	 *  distribution's tag header, request collapsing, ESI tags pass through */
	cloudfront: CLOUDFRONT,
	/** its own and the standard targeted headers, `Cache-Tag` purge, `Vary` NOT in the key, the
	 *  Worker's own Cache API keys */
	cloudflare: CLOUDFLARE,
	/** Cloudflare with the Workers Cache in place of the Cache API (postrender spec §8.1a): the zone
	 *  log describes its hits, so the Worker writes no Cache API subrequest records */
	'cloudflare-workers-cache': {
		...CLOUDFLARE,
		name: 'cloudflare-workers-cache',
		logs: { format: 'http-requests', subrequests: false, lossRate: 0 }
	},
	/** a CDN with no request-time node reads (Varnish VCL, postrender spec §8.5): keyed by URL,
	 *  honouring `Vary`, purging by surrogate key */
	vcl: {
		...RFC,
		name: 'vcl',
		targeted: ['surrogate-control'],
		collapse: true,
		tags: 'surrogate-key',
		runtime: 'vcl',
		purgeLatencyMs: 1_000
	},
	/** CloudFront in front of a URL-keyed cache by the book, reached through a TLS-terminating
	 *  proxy (postrender spec §10.4, §10.7): a keyed answer the inner tier kept for one value must
	 *  never reach another */
	'two-tier': { ...CLOUDFRONT, name: 'two-tier', innerTier: 'rfc', tls: 'proxy' },
	/** a badly set up CDN: caches everything for an hour, ignores `Vary` and the query string */
	hostile: {
		...RFC,
		name: 'hostile',
		targeted: [],
		varyMode: 'ignores',
		query: false,
		force_ttl: 3600,
		collapse: true
	}
};

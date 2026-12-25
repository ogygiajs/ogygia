/**
 * `@ogygia/postrender/defaults`: every default and fixed bound, one `const` each, each with its
 * reason (owner ruling Q6). A test names each one (test/defaults.test.ts), and fails when the
 * constant changes without the test changing, so no number drifts silently. A value derived from
 * these (`settledMs`, `og-fresh`'s max-age, the effective drain) is computed where it is used,
 * never configured on its own.
 *
 * @packageDocumentation
 */
import { policy, type Policy } from '@ogygia/machine';

/** Seconds a leaf is fresh by default: the longest staleness an app tolerates, by default, for
 *  content no source evicts. Content that sources evict is exact at any ttl. An hour bounds the
 *  unevicted case, and costs one render per variant per region per hour on a hot page. */
export const DEFAULT_TTL_SEC = 3_600;
/** A guard against typos. Nothing inside a stored page outlives its leaf, and the grants carry
 *  what remains of a leaf's life, so a year is safe. */
export const TTL_MAX_SEC = 31_536_000;
/** Stale-while-revalidate is opt-in (owner ruling 2). */
export const DEFAULT_SWR_SEC = 0;
/** Stale-if-error is on (owner ruling 2): ten minutes covers a failed deploy's rollback, the outage
 *  it exists for. Every value is capped by `changesAt`. */
export const DEFAULT_SIE_SEC = 600;
/** Background renders (swr refreshes, `warm`) at once per process. Past it a stale leaf is served
 *  and no render runs: the cap trades only staleness for origin load, at a fixed small share. */
export const BACKGROUND_RENDERS = 4;
/** Renders of one key at once per process (core's `get` enforces it before every ticket): a hot
 *  page's expiry costs at most four renders per process, and the first four visitors keep their
 *  first byte. */
export const STREAM_RENDERS_PER_KEY = 4;
/** How long a copy whose optional tag was cut can outlive an eviction by that tag, past
 *  `settledMs`: the same order as the slowest purge's latency, so a cut copy is no staler than a
 *  purged one in the worst case. */
export const CUT_TTL_SEC = 60;
/** The platform's drain: the longest an old instance keeps answering after a deploy. Its floor is
 *  `settledMs`, so the drain purge never comes before a refill that started before it could land. */
export const DEFAULT_DEPLOY_DRAIN_MS = 600_000;
/** Bounds the previous build's snapshot's size (about 10 MB at most), not `warm`'s time. */
export const SNAPSHOT_MAX_LEAVES = 10_000;
/** Cloudflare walk steps: every read of a page and its holes fits the request budget,
 *  `(1 + CLOUDFLARE_MAX_INCLUDES) × (CLOUDFLARE_MAX_WALK + 2) + CLOUDFLARE_BUDGET_RESERVE ≤
 *  CLOUDFLARE_REQUEST_BUDGET`, and six is twice the deepest keyed page the flags spec models. */
export const CLOUDFLARE_MAX_WALK = 6;
/** Includes run in process and share the request's budget and its log invocation; a fifth hole
 *  keeps its fallback and the browser fetches it, which costs latency, never correctness. */
export const CLOUDFLARE_MAX_INCLUDES = 4;
/** Cloudflare's per-request cap on Cache API calls, shared with `fetch()` subrequests: Free's 50,
 *  which holds on every plan. */
export const CLOUDFLARE_REQUEST_BUDGET = 50;
/** Kept for the page's one uncached `fetch`, so the platform never refuses it and the visitor never
 *  sees a Worker exception. Only the page may spend it. */
export const CLOUDFLARE_BUDGET_RESERVE = 1;
/** Cloudflare's `maxFillMs`: a fill stops reading its clone at its start plus this and stores
 *  nothing, so it is a bound by construction; it matches `waitUntil`'s 30 s after the response. */
export const CLOUDFLARE_MAX_FILL_MS = 30_000;
/** CloudFront walk steps: each costs one KVS read (two with the route node), within the function's
 *  10 KB code budget; four cover every keyed page the flags spec models. */
export const CLOUDFRONT_MAX_WALK = 4;
/** Akamai sub-requests per handler, by resource tier (vendor fact): an Akamai walk's `maxWalk`. */
export const AKAMAI_SUBREQUESTS: {
	readonly basic: 2;
	readonly dynamic: 4;
	readonly enterprise: 10;
} = { basic: 2, dynamic: 4, enterprise: 10 } as const;
/** The refresh lease's seconds: a cost bound, not a safety one (a refresh slower than it lets one
 *  more start, which never serves a wrong page). */
export const REFRESH_LEASE_SEC = 60;
/** A KVS batch is retried for two minutes; past that the node stays missing and the next request
 *  that needs it repairs it. */
export const PUBLISH_POLICY: Policy = policy({
	attempts: 6,
	backoff: [500, 2_000, 8_000],
	jitter: 0.2,
	deadline: 120_000
});
/** The KVS publish lease's seconds: past `PUBLISH_POLICY.deadline` plus one attempt plus clock
 *  slack, so a holder never works past its lease. */
export const PUBLISH_LEASE_SEC = 180;
/** One KVS batch call's timeout; a batch starts only with this much lease left. */
export const PUBLISH_ATTEMPT_MS = 15_000;
/** A purge is retried for as long as a deploy drain: one given up leaves a copy until its ttl. */
export const PURGE_POLICY: Policy = policy({
	attempts: 8,
	backoff: [1_000, 5_000, 30_000],
	jitter: 0.2,
	deadline: 600_000
});
/** A region's evict is retried as a publish is; past it the region is said and reported. */
export const REGION_POLICY: Policy = policy({
	attempts: 6,
	backoff: [500, 2_000, 8_000],
	jitter: 0.2,
	deadline: 120_000
});
/** `og-fresh` keeps up to eight resource hashes (63 bytes). */
export const FRESH_COOKIE_MAX = 8;
/** Clock and delivery slack on `og-fresh`'s max-age, past the purge latency and `settledMs`. */
export const FRESH_COOKIE_SLACK_SEC = 5;
/** KVS puts stop this far below its 5 MB cap, so one more full batch (50 × (512 B + 1 KB)) always
 *  fits: deletes and the pointer move are what that batch is for. */
export const KVS_HEADROOM_BYTES = 81_920;
/** The longest key any tier keeps whole (Akamai's `PMUSER` cap, less margin): core's, with the
 *  rest of the key grammar it reads CDN logs by. */
export { MAX_KEY_CHARS } from '@ogygia/core/internal/edge-key';
/** The vendors' caps on the field a log record rides in. Cloudflare's 16,384 characters are per
 *  invocation, shared by 1 + `CLOUDFLARE_MAX_INCLUDES` records and the exceptions. */
export const LOG_RECORD_BYTES: {
	readonly cloudfront: 800;
	readonly akamai: 1_000;
	readonly cloudflare: 2_000;
} = { cloudfront: 800, akamai: 1_000, cloudflare: 2_000 } as const;
/** The client sets its User-Agent, so a record clips it first; 256 characters keep every token bot
 *  detection reads. */
export const LOG_UA_CHARS = 256;
/** A record whose path is longer is truncated (`t=1`), never carrying a clipped path that would
 *  name another page. */
export const LOG_PATH_CHARS = 1_024;
/** PROVISIONAL-OWNER: a pin whose certificate expires within a month is reported (one renewal
 *  cycle, long enough to roll a second pin in). */
export const EDGE_CERT_WARN_DAYS = 30;
/** PROVISIONAL-OWNER: `check()` runs again every six hours. */
export const CHECK_INTERVAL_MS = 21_600_000;
/** Below it, more than one proved miss in a hundred has no log record. */
export const LOG_GAP_MIN_RATIO = 0.99;
/** Logs arrive minutes late; fifteen minutes hold enough misses to measure. */
export const LOG_GAP_WINDOW_MS = 900_000;
/** The most proved misses the gap window remembers: past it, a miss is not measured (the share
 *  stays an estimate from the ones that were). */
export const LOG_GAP_MAX_RIDS = 100_000;
/** The CloudFront real-time log fields the views receiver reads, in the order the log
 *  configuration lists them (`cloudfront({ logFields })` names another order). */
export const CLOUDFRONT_LOG_FIELDS: readonly string[] = [
	'timestamp',
	'cs-host',
	'cs-uri-stem',
	'sc-status',
	'cs-user-agent',
	'x-edge-result-type'
];
/** The most distinct once-per-key messages a process says before one `postrender_say_saturated`. */
export const SAY_MAX = 500;
/** `postrender_edge_unproven` repeats at most once a minute: a misconfigured CDN causes it on every
 *  request. */
export const UNPROVEN_SAY_INTERVAL_MS = 60_000;
/** Whether the CloudFront function mints `og-vid`: off until the release checklist confirms that
 *  viewer-response sees the request function's header. */
export const CLOUDFRONT_MINTS = false;
/** The only header Akamai documents both for TTL precedence and for `dca=esi`. */
export const AKAMAI_GRANT_FIELD = 'edge-control';
/** Path segments that become `og.p.` prefix tags. */
export const PREFIX_TAG_DEPTH = 3;
/** The memory backend's cap: 64 MiB, a fixed fraction of a small instance. */
export const DEFAULT_MEMORY_BYTES = 67_108_864;
/** Valid in the tag alphabet. Two apps on one zone, bus or backend must set `name`. */
export const DEFAULT_APP_NAME = 'app';
/** The most keys of one page devtools lists as its tree: enough for a page with a few varies and
 *  their values, and bounded, as the list is read on a request with devtools on. */
export const DEVTOOLS_TREE_MAX = 64;

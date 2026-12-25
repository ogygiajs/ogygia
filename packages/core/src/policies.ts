/**
 * EVERY RETRY, BACKOFF AND DEADLINE OF THE RUNTIME AND THE SERVER, NAMED ONCE (#313). Each is a
 * `policy()` of `@ogygia/machine` named for what it protects, with the reason for its numbers
 * beside it: the work that tries again reads them from here, never a number of its own.
 *
 * These are the numbers the code used before they were named (no behavior moved with them), so
 * tuning one is a change here and nowhere else. Each is marked pure: a bundle keeps only the ones
 * its code reads (the browser runtime does not ship the server's render and stream deadlines).
 */
import { policy, type Policy } from '@ogygia/machine';

/** A lazy chunk of the runtime (the hydrate core, the navigation chunk, devalue): one more try at
 *  once when its download fails, under a fresh URL (`import_again`). A dropped download is usually
 *  a blip; a second failure is a real outage, and the caller's own recovery takes over. */
export const download: Policy = /* @__PURE__ */ policy({
	attempts: 2,
	backoff: 0,
	jitter: 0,
	deadline: Infinity
});

/** devalue's download for a read that runs once (a streamed value's resolver): asked for again
 *  after 1, 2, 4 and 8 s, then left (the network is down; the reads wait, as before). */
export const devalue_download: Policy = /* @__PURE__ */ policy({
	attempts: 5,
	backoff: 1000,
	jitter: 0,
	deadline: Infinity
});

/** A region's download, online: a hole's fetch of its region, and an island's code (#2271): three
 *  tries, 0.5 s then 1 s apart, before a hole keeps its fallback and an island its server markup.
 *  Long enough for a server restart's blip or a network that just came back, short enough that a
 *  broken region settles fast (runtime/network.ts `next_try`). Each wait is cut by up to half, at
 *  random (#2371). A page's holes that failed wait for one try together (runtime/hole-retries.ts):
 *  the holes of a batch ask again as one batch, the others behind one hole's try, and that try's
 *  answer, however slow (up to `stream`'s deadline), lets the rest ask a moment apart. Those tries
 *  draw on the page's budget: a fifth of the first asks of the last minute, and at least two; a try
 *  that got its answer is not spent. So ten holes failing for good send twelve requests, not
 *  thirty, and a hole failing alone, now or minutes after an outage, keeps both of its retries. An
 *  island's code does not draw on it. */
export const region_fetch: Policy = /* @__PURE__ */ policy({
	attempts: 3,
	backoff: [500, 1000],
	jitter: 0.5,
	deadline: Infinity,
	budget: { share: 0.2, floor: 2, window: 60_000 }
});

/** A hole the endpoint rate-limited (a 429, #959): its tries are `region_fetch`'s, and the wait
 *  before each is what the 429's `Retry-After` says (the visitor's window), at most this backoff: a
 *  window longer than a minute (a misconfigured or hostile answer) never parks a hole for good. A
 *  429 with no `Retry-After` waits `region_fetch`'s own backoff. The holes waiting with it wait at
 *  least that long, plus up to half again at random, and ask together (runtime/hole-retries.ts). */
export const region_rate_limited: Policy = /* @__PURE__ */ policy({
	attempts: 3,
	backoff: [60_000],
	jitter: 0,
	deadline: Infinity
});

const RENDER_MS = 10_000;
const PAGE_FACTS_MS = 5_000;
const STREAM_SLACK_MS = 2_000;

/** A region's server render, its wait for a render slot included: one try within 10 s (#195). A
 *  render stuck on a hung upstream past it is abandoned, so it never holds a slot for good. */
export const render: Policy = /* @__PURE__ */ policy({
	attempts: 1,
	backoff: 0,
	jitter: 0,
	deadline: RENDER_MS
});

/** A vary store's backend evict: one try, given 2 s (a post's answer and a clear wait on it); the
 *  whole evict, its marks included, is given up at `evict_deadline`, and one not confirmed by then
 *  doubts as a refused one does. */
export const vary_evict: Policy = /* @__PURE__ */ policy({
	attempts: 1,
	backoff: 0,
	jitter: 0,
	deadline: 2_000
});

/** A vary store's evict mark write: three tries within 2 s. */
export const vary_mark: Policy = /* @__PURE__ */ policy({
	attempts: 3,
	backoff: [50, 250],
	jitter: 0.2,
	deadline: 2_000
});

/** A batch stream of holes: given up when it sends no bytes for longer than its server may take for
 *  one part (#214, #2371): the page lookup's deadline, then the render's, which starts after it,
 *  and 2 s for the network. The server sends a hole's part only once it has
 *  rendered, so quiet seconds are a slow lookup or render, not a dead stream. */
export const stream: Policy = /* @__PURE__ */ policy({
	attempts: 1,
	backoff: 0,
	jitter: 0,
	deadline: PAGE_FACTS_MS + RENDER_MS + STREAM_SLACK_MS
});

/** An island file's recovery during a deploy's rollover: the current build's map asked at once,
 *  then after 1, 3 and 9 s while it settles (a rollover settles in seconds). */
export const rollover: Policy = /* @__PURE__ */ policy({
	attempts: 4,
	backoff: [1000, 3000, 9000],
	jitter: 0,
	deadline: Infinity
});

/** A hole refused for its server, not its request (`sig`, `shape`, `foreign-key`: the answering
 *  server checks capabilities of another build or key, #1752): asked once more after 0.5 s, since a
 *  rolling deploy's load balancer may route the second ask to a server of the page's own build. */
export const region_other_build: Policy = /* @__PURE__ */ policy({
	attempts: 2,
	backoff: [500],
	jitter: 0,
	deadline: Infinity
});

/** A page lookup for a render outside its page (server/render-page.ts): one try within 5 s, the wait
 *  for a lookup place included (#2371). It runs the page's whole server load, so an upstream that
 *  hangs would hold every region request open; past this the render goes on with an empty
 *  `page.data`, said in production. The region's own render deadline starts after it. */
export const page_facts: Policy = /* @__PURE__ */ policy({
	attempts: 1,
	backoff: 0,
	jitter: 0,
	deadline: PAGE_FACTS_MS
});

---- MODULE PageFreshPromise ----
\* What a stored page's freshness owes every visitor, at origin and at the edge, from postrender's
\* freshness page (the proposed sentences below, for its docs), with no mechanism. A page is fresh
\* for `ttl` from when its render read its data, may then be served stale while one refresh runs
\* (`swr`) or while renders fail (`sie`), and never past the `changesAt` of what it read.
EXTENDS Prelude

\* Proposed: "No tier serves a page fresh past the time its render read its data plus `ttl`, however
\* many caches are stacked." A copy's fresh window ends by its read plus ttl.
TtlBoundAcrossTiers(fresh_until, bound) == fresh_until <= bound

\* Proposed: "Every tier serves a page fresh until its data-read timestamp plus `ttl` (or
\* `changesAt`, if earlier), so a copy ages once." A copy's fresh window lasts that long.
EdgeServesFreshUntilTtl(fresh_until, bound) == fresh_until >= bound

\* Proposed: "Once an eviction and its purges complete, no tier serves a pre-eviction copy, fresh or
\* stale." A page served after an evict settled is the version after it.
NotBefore(served, settled, current) == (served /\ settled) => current

\* Proposed: "A stale page is refreshed one at a time: once per page across a region when the
\* backend supports leases, or once per process otherwise." At most one refresh of the page runs.
OneRefresh(running) == running <= 1

\* Proposed: "A refresh that began before an eviction can never write its result back after the
\* eviction." Origin holds no page from before the last evict.
NoRefreshAfterClear(stored, current) == stored => current

\* Proposed: "No page is served, fresh or stale, past the `changesAt` of any vary it read; during an
\* outage past that time, every tier returns the error." Nothing is served from a copy at or past
\* it.
CappedByChange(served, before_change) == served => before_change

\* Proposed: "A stale-if-error copy is served only when the render it stands in for failed."
SieOnlyAfterFailure(sie, failed) == sie => failed

\* Proposed: "Stale-if-error does not require stale-while-revalidate: a page past `ttl` and within
\* `sie` attempts a live render and falls back to the stale copy only if that render fails." Origin
\* never answers the error while its page is within `sie`.
SieWithoutSwr(errored, within_sie) == errored => ~within_sie

\* Proposed: "A `404` or `410` render evicts the page so an outage can never resurrect it from stale
\* cache." Once the page is gone, origin holds no copy of it.
GoneNeverStale(gone, stored) == gone => ~stored

\* Proposed: "Stale-while-revalidate goes only to an edge whose background refreshes origin can tell
\* from visitors." An edge whose refreshes are not marked holds no stale-while-revalidate window.
SwrOnlyMarked(unmarked, stale_until, fresh_until) == unmarked => stale_until <= fresh_until
====

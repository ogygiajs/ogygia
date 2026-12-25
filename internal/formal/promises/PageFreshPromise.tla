---- MODULE PageFreshPromise ----
\* What a stored page's freshness owes every visitor, at origin and at the edge, from postrender's
\* freshness page (the proposed sentences below, for its docs), with no mechanism. A page is fresh
\* for `ttl` from when its render read its data, may then be served stale while one refresh runs
\* (`swr`) or while renders fail (`sie`), and never past the `changesAt` of what it read.
EXTENDS Prelude

\* Proposed: "No tier serves a page fresh past the time its render read its data plus `ttl`, however
\* many caches are stacked." A copy's fresh window ends by its read plus ttl.
TtlBoundAcrossTiers(fresh_until, bound) == fresh_until <= bound

\* Proposed: "Every tier serves a page fresh until its read plus `ttl` (or its `changesAt`, if
\* sooner): a copy is aged once." A copy's fresh window lasts that long.
EdgeServesFreshUntilTtl(fresh_until, bound) == fresh_until >= bound

\* Proposed: "Once an evict and its purges have landed, no tier serves the page from before it,
\* fresh or stale." A page served after an evict settled is the version after it.
NotBefore(served, settled, current) == (served /\ settled) => current

\* Proposed: "A stale page is refreshed once at a time: one refresh per page in a region whose
\* backend holds the lease, one per process without it." At most one refresh of the page runs.
OneRefresh(running) == running <= 1

\* Proposed: "A refresh that started before an evict never writes its page back after it." Origin
\* holds no page from before the last evict.
NoRefreshAfterClear(stored, current) == stored => current

\* Proposed: "No page is served, fresh or stale, past the `changesAt` of what it read; during an
\* outage past it, every tier answers the error." Nothing is served from a copy at or past it.
CappedByChange(served, before_change) == served => before_change

\* Proposed: "A stale-if-error copy is served only when the render it stands in for failed."
SieOnlyAfterFailure(sie, failed) == sie => failed

\* Proposed: "Stale-if-error needs no stale-while-revalidate: a page past `ttl` and within `sie` is
\* rendered, and served stale if that render fails." Origin never answers the error while its page
\* is within `sie`.
SieWithoutSwr(errored, within_sie) == errored => ~within_sie

\* Proposed: "A render that answers 404 or 410 evicts the page, so no outage brings it back stale."
\* Once the page is gone, origin holds no copy of it.
GoneNeverStale(gone, stored) == gone => ~stored

\* Proposed: "Stale-while-revalidate goes only to an edge whose background refreshes origin can tell
\* from visitors." An edge whose refreshes are not marked holds no stale-while-revalidate window.
SwrOnlyMarked(unmarked, stale_until, fresh_until) == unmarked => stale_until <= fresh_until
====

---- MODULE StoredPagePromise ----
\* What postrender owes the requests for one stored page and the clears of it, from the
\* postrender docs (apps/docs/src/content/docs/12-postrender: 06-invalidate, 15-debug), with no
\* mechanism. A request is answered with a version of the page: the stored copy, the render it
\* joined, or its own render. A clear names the page: what it takes out is the page as it was
\* before it.
EXTENDS Prelude

\* "Clearing removes the page from the store and purges every configured CDN edge so the next
\* request renders and stores a fresh copy." A request that came after a clear answered is never
\* answered with the page from before that clear.
NotBefore(answered, page, came) == answered => page >= came

\* "Clearing removes the page from the store". Clears during a render: "Postrender refuses to store
\* it". Once nothing is out, the store keeps no page rendered before the last clear: not one stored
\* before it (the first quote), not one a render a clear ended would store (the second).
NotKept(old, quiet) == quiet => ~old

\* "releases any other requests waiting on it so they re-render together once and store the fresh
\* result." No request waits on a render a clear ended.
LetGo(waits_on_ended) == ~waits_on_ended

\* "re-render together once". The `join` row: "Rendered by a concurrent request that arrived at the
\* same moment, and served from what that request stored." One render of each version of the page is
\* out at a time.
Once(renders) == renders <= 1

\* "store the fresh result." Once nothing is out, a version rendered and stored since the last clear
\* is what the store keeps. The wider part is a model assumption and a code fact, not a quote: every
\* render ends once all is quiet, the store keeps what it is given, and the TTL is not modelled.
Stored(rendered, holds, quiet) == (quiet /\ rendered) => holds

\* "served from what that request stored." and "releases any other requests waiting on it so they
\* re-render together once": a request that came is answered.
Asked(s) == s \notin {"idle", "done"}
Answered(s) == s = "done"
====

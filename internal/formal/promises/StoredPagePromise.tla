---- MODULE StoredPagePromise ----
\* What postrender owes the requests for one stored page and the clears of it, from the
\* postrender docs (apps/docs/src/content/docs/12-postrender: 04-invalidate, 07-debug), with no
\* mechanism. A request is answered with a version of the page: the stored copy, the render it
\* joined, or its own render. A clear names the page: what it takes out is the page as it was
\* before it.
EXTENDS Prelude

\* "Clearing takes the page out of the store and purges it at every CDN edge you configured, and
\* the next request renders it again and stores the new version." A request that came after a
\* clear answered is never answered with the page from before that clear.
NotBefore(answered, page, came) == answered => page >= came

\* Clears during a render: "Postrender doesn't store that render." Once nothing is out, the store
\* keeps no page rendered before the last clear.
NotKept(old, quiet) == quiet => ~old

\* "the requests that were waiting for it are let go to render the page again, together, once."
\* No request waits on a render a clear ended.
LetGo(waits_on_ended) == ~waits_on_ended

\* "together, once." The `join` row: "Rendered by another request that came in at the same moment,
\* and served from what it stored." One render of each version of the page is out at a time.
Once(renders) == renders <= 1

\* "That render is stored." Once nothing is out, a version rendered and stored since the last
\* clear is what the store keeps.
Stored(rendered, holds, quiet) == (quiet /\ rendered) => holds

\* "served from what it stored." and "let go to render the page again": a request that came is
\* answered.
Asked(s) == s \notin {"idle", "done"}
Answered(s) == s = "done"
====

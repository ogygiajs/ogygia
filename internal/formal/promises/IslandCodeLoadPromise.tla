---- MODULE IslandCodeLoadPromise ----
\* What loading an island's code owes the page, from the client islands and SPA router docs, the
\* runtime's message words and the JSDoc of the loader (packages/core/src/runtime/import-again.ts,
\* entry-locations.ts), with no mechanism.
EXTENDS Prelude

\* The SPA router docs, island files after a deploy: "If that build's files are still on your
\* server or CDN, the page runs its own build's code throughout." While the page's own file is
\* there, no island runs the current build's file in its place.
OwnBuildWhileThere(there, woke_current) == there => ~woke_current

\* The client islands docs: "After a deploy, ogygia retries with the current build's file before it
\* reports this." The SPA router docs: "If they're gone, each island reads" the build's map "and
\* wakes on the current build's code". A file gone after a deploy fails no island on its own: an
\* island's load fails only when a download, a dependency or the map failed it (no answer, a
\* dependency's failure, an unreadable map, or a map a cache kept from before the deploy).
FailsOnlyWhenHurt(failed, hurt) == failed => hurt

\* The client islands docs, of a file whose own import failed: "and the browser keeps that failure
\* until the page reloads", said "once per page". The loader: "A retry whose own file came and
\* still failed is a dependency's failure, which no URL fixes".
ReloadOnlyWhenBroken(said, broken) == said > 0 => broken
ReloadSaidOnce(said) == said <= 1

\* The loader, of `retry_url`: "with its retry mark: a URL the module map has not seen." A retry
\* never asks under a URL asked before, which the browser keeps failed.
FreshUrl(reused) == ~reused

\* The rollover: "the current build's map asked at once, then after 1, 3 and 9 s while it settles".
\* Each round goes by what its own read of the map answers: a read out is never thrown away under
\* an island waiting on it, which would spend that island's round on an answer it never heard.
RoundsHearTheirRead(lost) == ~lost

\* AGENTS.md: "A wait never hangs." An island waiting for its code wakes or fails.
Settles(waiting) == ~waiting
====

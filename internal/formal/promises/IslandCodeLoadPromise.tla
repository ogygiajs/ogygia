---- MODULE IslandCodeLoadPromise ----
\* What loading an island's code owes the page, from the client islands and SPA router docs, the
\* runtime's message words and the JSDoc of the loader (packages/core/src/runtime/import-again.ts,
\* entry-locations.ts), with no mechanism.
EXTENDS Prelude

\* The client islands docs, of an island whose code can't be fetched: "After a deploy, ogygia
\* automatically retries against the current build's manifest before reporting a failure." The loader, `import_entry`: "the
\* CURRENT build's location" when its own failed. An island runs another build's file only once its
\* own file failed and a map of the builds named that file for it: never unasked, never one no map
\* named. This wins over the SPA router docs' "runs its own build's code end-to-end", which says
\* which build a page navigates on, not where an island whose own file failed recovers.
OtherBuildOnlyNamed(other, named) == other => named

\* The client islands docs: "After a deploy, ogygia automatically retries against the current build's
\* manifest before reporting a failure." The SPA router docs: "If those old assets are gone, each
\* island reads" the build's map "and wakes using the current build's code". A file gone after a
\* deploy fails no island on its own: an
\* island's load fails only when a download, a dependency or the map failed it (no answer, a
\* dependency's failure, an unreadable map, or a map a cache kept from before the deploy).
FailsOnlyWhenHurt(failed, hurt) == failed => hurt

\* The client islands docs, of a file whose own import failed: "a dependency failed and the browser
\* cached that rejection until reload", logged "once per page". The loader: "A retry whose own file came and
\* still failed is a dependency's failure, which no URL fixes". And the islands docs: "After a
\* deploy, ogygia automatically retries against the current build's manifest before reporting a failure": a reload is said
\* only for a file no recovery loads, so never while no island has given up (`early`): a page told
\* to reload for an island that then woke spends its one message on nothing.
ReloadOnlyWhenBroken(said, broken, early) == said > 0 => broken /\ ~early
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

---- MODULE SoftRefreshPromise ----
\* What the soft refresh (`invalidateAll`, `invalidate`) owes the app and the visitor, from the JSDoc
\* of packages/core/src/runtime/soft-refresh.ts and of `invalidate_all` (router-nav.ts), the
\* packages' changelogs and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* soft-refresh.ts: "Refreshing never cancels a real click navigation". A navigation out (the
\* router's, or the browser's load of a page the router handed it) stays out through every step but
\* its own going in (or the browser keeping the page on screen instead), and no reload is asked
\* under it.
NeverCancels(out, goes_on, reloaded) == out => goes_on /\ ~reloaded

\* soft-refresh.ts: "a real navigation ends it (its answer belongs to the page being left, #202)".
\* CHANGELOG (#216): "A soft refresh (invalidateAll) still in flight when the visitor navigates no
\* longer merges the old page's head and data into the new one". What the head and the data say is
\* of the page on screen.
OfPageOnScreen(merged_of, on_screen) == merged_of = on_screen

\* CHANGELOG (#324): "`invalidateAll` during a navigation refreshes the page on screen, not the page
\* the navigation is still bringing". A refresh out fetches the page on screen.
FetchesOnScreen(fetches, on_screen) == fetches = on_screen

\* soft-refresh.ts: "a newer refresh supersedes it". An answer merged is the newest refresh's.
NewestWins(merged, newest) == merged => newest

\* `invalidate_all`: "the page's data is never left stale without a word". A refresh that was not
\* ended by a newer refresh or a navigation ends merged, handed to the browser with `reload`, or
\* saying `soft_refresh_failed`.
NeverQuiet(done, superseded, merged, reloaded, said) ==
    done /\ ~superseded => merged \/ reloaded \/ said

\* `invalidate_all`: an answer it cannot merge "is handed to the browser with `reload`, at most once
\* per page in ten seconds". (The ten seconds are not modelled: every step is within them.)
ReloadsOnce(reloads) == reloads <= 1

\* AGENTS.md: "A wait never hangs." The promise `invalidateAll()` gave its caller settles.
Waiting(called, settled) == called /\ ~settled
Settled(called, settled) == called /\ settled
====

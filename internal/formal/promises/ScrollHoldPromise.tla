---- MODULE ScrollHoldPromise ----
\* What a Back or Forward owes the visitor about where its page is, from the SPA router docs' Page
\* swaps (apps/docs/src/content/docs/02-app/00-spa-router), the JSDoc of `hold_scroll` and
\* `SCROLL_HOLD_MS` (packages/core/src/runtime/router-nav.ts) and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* Page swaps: Back and Forward "restore the visitor's previous scroll position. The router locks
\* onto that scroll offset as islands above it wake and expand". `hold_scroll`: "each time the page's size
\* changes it is put back". While the hold is on and the page has laid out (no change of its size
\* still to be seen, no scroll still to be heard), the page is where the visitor left it, or as near
\* as the page's height lets it be.
PutBack(held, laid_out, at, wanted) == held /\ laid_out => at = wanted

\* Page swaps: the router holds it, "releasing control as soon as the visitor scrolls, clicks, or
\* types". Once the visitor did, the page is theirs.
UntilVisitor(visitor, held) == visitor => ~held

\* `hold_scroll`: it is held "until the islands above the saved position that wake on their own
\* have woken and laid out, the visitor scrolls, clicks or types themselves, the page's visit ends",
\* "or a scroll that is not a layout change (the app's own" scrollTo "moves it elsewhere", and
\* `SCROLL_HOLD_MS`: "The most a Back or Forward holds its page for a region above that never
\* settles". A hold ends for one of those, and for nothing else.
EndsOnlyWhen(ended, settled, timed_out, visitor, visit_ended, moved) ==
    ended => settled \/ timed_out \/ visitor \/ visit_ended \/ moved

\* `hold_scroll`: "So the position is held, with the browser's anchoring off". AGENTS.md: "Every
\* listener, timer, observer and fetch has an owner": the browser's anchoring is off exactly while
\* the hold is on.
AnchoringOff(held, anchoring_off) == anchoring_off <=> held

\* `hold_scroll`: the hold ends when "the page's visit ends (`visit`: a newer navigation takes
\* over)". AGENTS.md: "Cleanups, listeners, timers, observers". A page left is held no more.
GoneWithVisit(visit_ended, held) == visit_ended => ~held

\* `SCROLL_HOLD_MS`: "The most a Back or Forward holds its page". AGENTS.md: "A wait never hangs."
\* A hold ends.
Over(held) == ~held
====

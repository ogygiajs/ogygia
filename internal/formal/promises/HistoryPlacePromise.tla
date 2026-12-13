---- MODULE HistoryPlacePromise ----
\* What the SPA router owes a visitor about where the browser is in their history against the page
\* on screen, when a `beforeNavigate` guard judges their Back and Forward, from the JSDoc of
\* `RouterHistory` in packages/core/src/runtime/router.ts, with no mechanism.
EXTENDS Prelude

\* `landed`: a popstate is "true when it is a step the visitor made, for the guards to judge. False
\* when it moved the page nowhere: onto the page's own entry, or the router's own step back." The
\* router's own step is never judged (the guard is not asked on it), and the guard is asked no more
\* often than the visitor stepped (the visitor's steps less the guard's asks is never below 0).
AtMostOnce(steps_less_asks, own_step_judged) == steps_less_asks >= 0 /\ ~own_step_judged

\* `landed`: "False when it moved the page nowhere: onto the page's own entry". `leave`: "The page
\* on screen is being left: keep where it is." A step onto the page's own entry leaves nothing.
MovesNowhere(onto_own, left) == onto_own => ~left

\* `refuse`: "The browser already moved, so it steps back to the page's entry, and the page on
\* screen stays at its address (#2807)." Once no step is on its way, the browser is on the page's
\* entry, unless it is on one the router "cannot step back from (no line holds both)".
Back(pending, on_page, can_step) == ~pending /\ (can_step => on_page)

\* The router's place: "Where the browser is in the visitor's history, against the page's entry":
\* "on: on" it, "off: on `pos`, which the router cannot step back from", "returning: on `pos`, with
\* the router's own step `by` on its way". Once no step is on its way, the place says where the
\* browser is.
KnowsWhere(placed_right) == placed_right
====

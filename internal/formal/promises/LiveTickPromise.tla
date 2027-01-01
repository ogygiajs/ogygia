---- MODULE LiveTickPromise ----
\* What a live region (a held region the server sends again) owes the page, from the live regions
\* docs (apps/docs/src/content/docs/01-regions/05-live-regions) and AGENTS.md, with no mechanism.
\* An answer's order is its data version `d` and its arrival `v`; 0 is none (no version, nothing on
\* screen).
EXTENDS Prelude

\* Live regions, ordering responses with a version: "lets the browser keep only the newest data".
\* "Responses with equal versions, or without a version, fall back to arrival order." f is older than
\* what is on screen when its data is older, or, by arrival, when it came first.
Older(f, than) ==
    /\ than.v # 0
    /\ IF f.d # 0 /\ than.d # 0 /\ f.d # than.d THEN f.d < than.d ELSE f.v =< than.v

\* Live regions: "Any response older than what's already on screen is ignored." What replaces an answer on
\* screen for the same region is never older than it.
KeepsNewest(replaced, same_region, new, old) == replaced /\ same_region => ~Older(new, old)

\* Live regions: "Either way, that slot always displays the latest update." A region on the page
\* shows the newest answer for the region its value is.
Follows(showing, shown, latest) == showing => shown = latest

\* Live regions: "Any `<Region>` on the page displaying that same region updates immediately." The same
\* region "is based on the component and its props, since that pair forms the region's identity."
\* AGENTS.md: "Every listener, timer, observer and fetch has an owner." A region listens at
\* the address it shows, once, and nowhere else: not at an address it left, and not once it left
\* the page.
ListensWhereItShows(listeners, shows_here) == listeners = IF shows_here THEN 1 ELSE 0

\* AGENTS.md: "A wait never hangs." An interactive tick's island ends up live, or is let go.
Settles(waiting) == ~waiting
====

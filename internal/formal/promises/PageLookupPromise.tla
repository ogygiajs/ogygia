---- MODULE PageLookupPromise ----
\* What a process's page lookups owe the renders that wait for them, from the changelogs of #2372
\* and #2419, the JSDoc of the lookup's bounds (packages/core/src/server/render-page.ts) and the
\* words of `outside_page_lookups_stuck` and `outside_page_lookup_written_off`, with no mechanism.
EXTENDS Prelude

\* The changelog of #2372: "a server runs at most 8 such page loads at once". PAGE_LOOKUPS_AT_ONCE:
\* "A load its lookup gave up on keeps its place until ogygia's handle has finished answering it."
\* `outside_page_lookup_written_off`: "past this ceiling it is written off and its place goes to the
\* next lookup". The loads that run and are not written off are at most the cap.
AtMostMax(counted, max) == counted <= max

\* PAGE_LOOKUPS_AT_ONCE: a load "keeps its place until ogygia's handle has finished answering it";
\* PAGE_LOOKUP_WRITE_OFF_MS: one written off has "its place is freed". The places held are the
\* loads that run and are not written off: none more (a place kept by nothing) and none fewer.
PlacesAreLoads(held, counted) == held = counted

\* The lookups wait for a place in a queue (packages/machine/README.md): "A place is handed on,
\* never free in between." While a lookup waits, no place is free.
WaitsOnlyWhenFull(any_waiting, held, max) == any_waiting => held = max

\* The changelog of #2419: "When stuck loads hold every page lookup place, new lookups now miss at
\* once". `outside_page_lookups_stuck`: "lookups miss at once instead of starting more loads".
MissesAtOnce(stuck, was, now, started) ==
    (stuck /\ was = "idle" /\ now # "idle") => (now = "missed" /\ ~started)

\* `outside_page_lookups_stuck`: "lookups miss at once until one ends, or is written off"; #3197: a
\* lookup already in line when every place becomes stuck misses at once, as a new one does. While
\* every place is held by a given-up load, no lookup waits.
NoneWaitsStuck(any_waiting, stuck) == any_waiting => ~stuck

\* The changelog of #2419: "A page lookup that gives up now aborts its data request", so the page's
\* `event.request.signal` fires. A load its lookup gave up on has had its signal aborted.
GivenUpAborts(given_up, aborted) == given_up => aborted

\* `outside_page_lookups_stuck`: "A lookup gives up after 5 s and aborts its data request". Only a
\* lookup that gave up aborts it: one that was answered, or whose load failed, never has its data
\* request aborted.
OnlyGivenUpAborts(aborted, gave_up) == aborted => gave_up

\* The changelog of #2372: "A region rendered outside its page now waits at most 5 s for its page's
\* data lookup"; AGENTS.md: "A wait never hangs." A lookup that waits is answered or misses, even
\* when no page load ever ends.
Waits(st) == st \in {"waiting", "loading"}
Settled(st) == st \in {"answered", "missed", "gave_up"}

\* PAGE_LOOKUP_WRITE_OFF_MS: "its place is freed and it is said, so a process always gets its
\* lookups back". A load its lookup gave up on gives its place back, even when it never ends.
HeldGivenUp(load) == load = "given_up"
PlaceBack(load) == load \in {"ended", "written_off"}
====

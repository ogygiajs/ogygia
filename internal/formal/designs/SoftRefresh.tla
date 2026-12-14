---- MODULE SoftRefresh ----
\* The soft refresh (packages/core/src/runtime/router-nav.ts invalidate_all, its machine in
\* soft-refresh.ts, SpaRouter.invalidateAll in router.ts), beside a click navigation of the SPA
\* router.
\*
\* The app calls `invalidateAll()`: the refresh fetches the page on screen (the router's, never the
\* page a navigation is still bringing), and a newer refresh ends the one before it (its fetch
\* aborted, its caller's promise settled with nothing done). Its answer is the network's: an ogygia
\* page it merges (its head and its data), a page it cannot merge (it hands the page to the browser
\* with `reload`, unless the guard's mark says it reloaded this page moments ago: then it says
\* `soft_refresh_failed`), or no page at all (it says `soft_refresh_failed`). A page it cannot merge
\* while a click navigation is out waits for the navigation, which brings the next page and ends it:
\* the reload would cancel the navigation. The visitor clicks a link to another page: a navigation
\* that goes in (its fetch answered and its page swapped in, in one step: Navigation holds the steps
\* of one) and ends every refresh still out. Each refresh's caller's promise settles.
\*
\* Not modelled: the ten seconds of the reload guard (every step is within them), the reload's own
\* load of the page (the rig counts it and the page stays, as Navigation's hand-off does), a click
\* while a navigation is out, a Back or Forward, a navigation handed to the browser or cancelled by a
\* guard, an error answer that is not ogygia's (a word, as no page is), an answer redirected to
\* another page, devalue that fails to load, and the router-less page (`router: false`: the same
\* `invalidate_all`, with the address bar for the page on screen and no navigation).
EXTENDS Prelude, Planted

CONSTANTS Pages, MaxCalls, MaxNavs

Calls == 1..MaxCalls

\* The navigation, among what is owed (each call is owed by its number).
TheNav == 0

\* screen: the page on screen. shown: what the head and the data are of: the page, and the refresh
\* that merged it (0: the page's own, from its load or its navigation). nav: the click navigation
\* ("idle", or "loading" to page `to`). navs: navigations started. call: each refresh, its state
\* ("none": not called; "out": its fetch out; "held": a page it cannot merge, waiting for the
\* navigation; "merged", "reloaded", "said": how it ended; "ended": a newer refresh or a navigation
\* ended it) and the page it fetches. settled: its caller's promise settled. reloads: by page, the
\* reloads asked. mark: the page the guard last let reload ("" when none). said: the
\* `soft_refresh_failed` words. last: the last step and its refresh (0 when none). again: by refresh,
\* the page fetch asked again after its abort (only with asks_after_abort, a flag it flips).
VARIABLES screen, shown, nav, navs, call, settled, reloads, mark, said, last, again

vars == <<screen, shown, nav, navs, call, settled, reloads, mark, said, last, again>>

P == INSTANCE SoftRefreshPromise

Init ==
    /\ \E p \in Pages :
        /\ screen = p
        /\ shown = [p |-> p, by |-> 0]
        /\ nav = [kind |-> "idle", to |-> p]
    /\ navs = 0
    /\ call = [c \in Calls |-> [st |-> "none", page |-> ""]]
    /\ settled = [c \in Calls |-> FALSE]
    /\ reloads = [p \in Pages |-> 0]
    /\ mark = ""
    /\ said = 0
    /\ last = [kind |-> "start", c |-> 0]
    /\ again = [c \in Calls |-> FALSE]

Live(c) == call[c].st \in {"out", "held"}

\* The refreshes still out or held end: their fetches aborted, their callers' promises to settle.
EndLive(spare) ==
    [c \in Calls |-> IF Live(c) /\ ~spare THEN [call[c] EXCEPT !.st = "ended"] ELSE call[c]]

\* The app calls `invalidateAll()`: the next refresh fetches the page on screen and ends the ones
\* before it.
Refresh(c) ==
    /\ call[c].st = "none"
    /\ \A d \in Calls : d < c => call[d].st # "none"
    /\ LET page == IF Bug("fetches_coming_page") /\ nav.kind = "loading" THEN nav.to ELSE screen
           older == EndLive(Bug("old_answer_lands"))
       IN call' = [older EXCEPT ![c] = [st |-> "out", page |-> page]]
    /\ nav' = IF Bug("refresh_ends_nav") THEN [nav EXCEPT !.kind = "idle"] ELSE nav
    /\ last' = [kind |-> "refresh", c |-> c]
    /\ UNCHANGED <<screen, shown, navs, settled, reloads, mark, said, again>>

\* The visitor clicks a link to page t.
Click(t) ==
    /\ nav.kind = "idle"
    /\ navs < MaxNavs
    /\ t # screen
    /\ nav' = [kind |-> "loading", to |-> t]
    /\ navs' = navs + 1
    /\ last' = [kind |-> "click", c |-> 0]
    /\ UNCHANGED <<screen, shown, call, settled, reloads, mark, said, again>>

App ==
    \/ \E c \in Calls : Refresh(c)
    \/ \E t \in Pages : Click(t)

\* Refresh c's answer comes and is taken: an ogygia page is merged; a page it cannot merge waits
\* for a navigation out, or is handed to the browser unless the guard refuses (a word); no page is
\* a word.
Ends(c, st) ==
    /\ call' = [call EXCEPT ![c].st = st]
    /\ settled' = [settled EXCEPT ![c] = TRUE]

Answer(c, k) ==
    /\ call[c].st = "out"
    /\ LET page == call[c].page
       IN CASE k = "page" ->
                /\ Ends(c, "merged")
                /\ shown' = [p |-> page, by |-> c]
                /\ UNCHANGED <<reloads, mark, said>>
            [] k = "fail" ->
                /\ IF Bug("fail_unsaid")
                   THEN /\ Ends(c, "quiet")
                        /\ UNCHANGED said
                   ELSE /\ Ends(c, "said")
                        /\ said' = said + 1
                /\ UNCHANGED <<shown, reloads, mark>>
            [] OTHER ->
                IF nav.kind = "loading" /\ ~Bug("reload_under_nav")
                THEN /\ call' = [call EXCEPT ![c].st = "held"]
                     /\ UNCHANGED <<settled, shown, reloads, mark, said>>
                ELSE IF mark = page /\ ~Bug("no_guard")
                THEN /\ Ends(c, "said")
                     /\ said' = said + 1
                     /\ UNCHANGED <<shown, reloads, mark>>
                ELSE /\ Ends(c, "reloaded")
                     /\ reloads' = [reloads EXCEPT ![page] = @ + 1]
                     /\ mark' = page
                     /\ UNCHANGED <<shown, said>>
    /\ last' = [kind |-> k, c |-> c]
    /\ UNCHANGED <<screen, nav, navs, again>>

\* The navigation's page goes in: it is on screen, with its own head and data, and every refresh
\* still out or held ends.
NavIn ==
    /\ nav.kind = "loading"
    /\ screen' = nav.to
    /\ shown' = [p |-> nav.to, by |-> 0]
    /\ nav' = [nav EXCEPT !.kind = "idle"]
    /\ call' = [c \in Calls |-> IF call[c].st = "held" \/ (Live(c) /\ ~Bug("nav_spares_refresh"))
                                THEN [call[c] EXCEPT !.st = "ended"] ELSE call[c]]
    /\ last' = [kind |-> "in", c |-> 0]
    /\ UNCHANGED <<navs, settled, reloads, mark, said, again>>

\* An ended refresh's caller's promise settles (with asks_after_abort, its page fetch, aborted, is
\* asked again, and again).
Settle(c) ==
    /\ call[c].st = "ended"
    /\ ~settled[c]
    /\ ~Bug("stale_hangs")
    /\ IF Bug("asks_after_abort")
       THEN /\ again' = [again EXCEPT ![c] = ~@]
            /\ UNCHANGED settled
       ELSE /\ settled' = [settled EXCEPT ![c] = TRUE]
            /\ UNCHANGED again
    /\ last' = [kind |-> "settle", c |-> c]
    /\ UNCHANGED <<screen, shown, nav, navs, call, reloads, mark, said>>

\* What is owed: each refresh's fetch lands and its caller's promise settles; the navigation's page
\* goes in.
Owers == Calls \cup {TheNav}
Busy(o) == IF o = TheNav THEN nav.kind = "loading" ELSE call[o].st # "none" /\ ~settled[o]
OwedBy(o) ==
    IF o = TheNav THEN NavIn
    ELSE (\E k \in {"page", "whole", "fail"} : Answer(o, k)) \/ Settle(o)

NeverCancels ==
    [][P!NeverCancels(nav.kind = "loading", nav'.kind = "loading" \/ last'.kind = "in",
        \E p \in Pages : reloads'[p] > reloads[p])]_vars
OfPageOnScreen == P!OfPageOnScreen(shown.p, screen)
FetchesOnScreen == \A c \in Calls : call[c].st = "out" => P!FetchesOnScreen(call[c].page, screen)
NewestWins ==
    \A c \in Calls :
        P!NewestWins(last.kind = "page" /\ last.c = c, \A d \in Calls : d > c => call[d].st = "none")
NeverQuiet ==
    \A c \in Calls :
        P!NeverQuiet(settled[c], call[c].st = "ended", call[c].st = "merged",
            call[c].st = "reloaded", call[c].st = "said")
ReloadsOnce == \A p \in Pages : P!ReloadsOnce(reloads[p])
Settles ==
    \A c \in Calls : P!Waiting(call[c].st # "none", settled[c]) ~> P!Settled(call[c].st # "none", settled[c])
====

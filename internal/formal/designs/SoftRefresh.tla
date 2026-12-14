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
\* while a click navigation is out waits for the navigation (`held`): the reload would cancel the
\* navigation. The visitor clicks a link to another page. The navigation's fetch is answered (the
\* network's step): a page the router renders is built (its seeds, its stylesheets, a yield of the
\* task) and then goes in (its commit, a step of its own), ending every refresh still out or held;
\* anything else (a page that is not ogygia's, a Kit csr=true page, a failed fetch) is handed to the
\* browser (`hand_off`), whose load of the next page is out from then on. router.ts `hand_off`:
\* "from here on the navigation is the browser's", so a hand-off ends every refresh held with a
\* word (the next page comes with the browser's load, and a reload would cancel it: a held refresh
\* never waits for a page that is not coming), and a page a refresh cannot merge while the browser's
\* load is out ends that refresh with a word too, even once the browser kept the page (a refresh
\* cannot tell a load that is coming from a page kept, a download whose page keeps its old data: it
\* says `soft_refresh_failed` rather than cancel the load). A refresh out at the hand-off goes
\* on: router-nav.ts says "a real navigation's commit ends a soft refresh in flight", and a hand-off
\* commits nothing. The browser may keep the page on screen for what it was handed (a download, a
\* 204): then no navigation is out, and a refresh begun after that reloads a page it cannot merge,
\* as one begun before any click does. Each refresh's caller's promise settles.
\*
\* Not modelled: the ten seconds of the reload guard (every step is within them), the reload's own
\* load of the page and the browser's load of a page handed to it (the rig counts each and the page
\* stays, as Navigation's hand-off does), a refresh begun after a hand-off and before the browser
\* either loads its page or keeps the one on screen (the code cannot tell which comes, and reloads a
\* page it cannot merge, over that load), a click while a navigation is out, a Back or Forward, a
\* click its guard cancels (the guard runs before the navigation is out, so nothing is out to end),
\* an error answer that is not ogygia's (a word, as no page is), devalue that fails to load, and the
\* router-less page (`router: false`: the same `invalidate_all`, with the address bar for the page
\* on screen and no navigation).
EXTENDS Prelude, Planted

CONSTANTS Pages, MaxCalls, MaxNavs

Calls == 1..MaxCalls

\* The navigation, among what is owed (each call is owed by its number).
TheNav == 0

\* screen: the page on screen. shown: what the head and the data are of: the page, and the refresh
\* that merged it (0: the page's own, from its load or its navigation). nav: the click navigation
\* ("idle"; "loading" to page `to`, its fetch out; "built", its page fetched and built, its commit
\* to come; "handed", given to the browser, whose load is out until the browser keeps the page
\* instead). navs: navigations started. call: each refresh, its state ("none": not called; "out":
\* its fetch out; "held": a page it cannot merge, waiting for the navigation; "merged", "reloaded",
\* "said": how it ended (a hand-off that ended it says a word too); "ended": a newer refresh or a
\* navigation's page going in ended it), the page it fetches, and whether a hand-off came while it
\* was out (`past`: the browser's load may be coming). settled: its caller's promise settled.
\* reloads: by page, the reloads asked. mark: the page the guard last let reload ("" when none).
\* said: the `soft_refresh_failed` words. last: the last step and its refresh (0 when none). again:
\* by refresh, the page fetch asked again after its abort (only with asks_after_abort, a flag it
\* flips).
VARIABLES screen, shown, nav, navs, call, settled, reloads, mark, said, last, again

vars == <<screen, shown, nav, navs, call, settled, reloads, mark, said, last, again>>

P == INSTANCE SoftRefreshPromise

Init ==
    /\ \E p \in Pages :
        /\ screen = p
        /\ shown = [p |-> p, by |-> 0]
        /\ nav = [kind |-> "idle", to |-> p]
    /\ navs = 0
    /\ call = [c \in Calls |-> [st |-> "none", page |-> "", past |-> FALSE]]
    /\ settled = [c \in Calls |-> FALSE]
    /\ reloads = [p \in Pages |-> 0]
    /\ mark = ""
    /\ said = 0
    /\ last = [kind |-> "start", c |-> 0]
    /\ again = [c \in Calls |-> FALSE]

Live(c) == call[c].st \in {"out", "held"}

\* A navigation is out: the router's (its fetch, or its commit to come) or the browser's.
NavOut == nav.kind \in {"loading", "built", "handed"}

\* The router's navigation is out: its page may still go in.
RouterNav == nav.kind \in {"loading", "built"}

\* The refreshes still out or held end: their fetches aborted, their callers' promises to settle.
EndLive(spare) ==
    [c \in Calls |-> IF Live(c) /\ ~spare THEN [call[c] EXCEPT !.st = "ended"] ELSE call[c]]

\* The app calls `invalidateAll()`: the next refresh fetches the page on screen and ends the ones
\* before it.
Refresh(c) ==
    /\ nav.kind # "handed"
    /\ call[c].st = "none"
    /\ \A d \in Calls : d < c => call[d].st # "none"
    /\ LET page == IF Bug("fetches_coming_page") /\ RouterNav THEN nav.to ELSE screen
           older == EndLive(Bug("old_answer_lands"))
       IN call' = [older EXCEPT ![c] = [st |-> "out", page |-> page, past |-> FALSE]]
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

\* The browser keeps the page on screen for the navigation handed to it (a download, a 204).
Kept ==
    /\ nav.kind = "handed"
    /\ nav' = [nav EXCEPT !.kind = "idle"]
    /\ last' = [kind |-> "kept", c |-> 0]
    /\ UNCHANGED <<screen, shown, navs, call, settled, reloads, mark, said, again>>

App ==
    \/ \E c \in Calls : Refresh(c)
    \/ \E t \in Pages : Click(t)
    \/ Kept

\* Refresh c's answer comes and is taken: an ogygia page is merged; a page it cannot merge waits
\* for a navigation out, ends with a word after a hand-off while it was out, or is handed to the
\* browser unless the guard refuses (a word); no page is a word.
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
                IF RouterNav /\ ~Bug("reload_under_nav")
                THEN /\ call' = [call EXCEPT ![c].st = "held"]
                     /\ UNCHANGED <<settled, shown, reloads, mark, said>>
                ELSE IF call[c].past /\ ~Bug("reload_under_nav")
                THEN /\ Ends(c, "said")
                     /\ said' = said + 1
                     /\ UNCHANGED <<shown, reloads, mark>>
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

\* The navigation's fetch is answered: a page the router renders is built, its commit to come;
\* anything else is handed to the browser, and every refresh held ends with a word (with
\* held_past_hand_off, a refresh held stays held).
NavAnswer(k) ==
    /\ nav.kind = "loading"
    /\ IF k = "built"
       THEN /\ nav' = [nav EXCEPT !.kind = "built"]
            /\ UNCHANGED <<call, settled, said>>
       ELSE /\ nav' = [nav EXCEPT !.kind = "handed"]
            /\ LET cut == {c \in Calls : call[c].st = "held" /\ ~Bug("held_past_hand_off")}
               IN /\ call' = [c \in Calls |->
                          IF c \in cut THEN [call[c] EXCEPT !.st = "said"]
                          ELSE IF call[c].st = "out" THEN [call[c] EXCEPT !.past = TRUE] ELSE call[c]]
                  /\ settled' = [c \in Calls |-> settled[c] \/ c \in cut]
                  /\ said' = said + Cardinality(cut)
    /\ last' = [kind |-> k, c |-> 0]
    /\ UNCHANGED <<screen, shown, navs, reloads, mark, again>>

\* The navigation's page goes in: it is on screen, with its own head and data, and every refresh
\* still out or held ends.
NavIn ==
    /\ nav.kind = "built"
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
Busy(o) == IF o = TheNav THEN RouterNav ELSE call[o].st # "none" /\ ~settled[o]
OwedBy(o) ==
    IF o = TheNav THEN NavIn \/ \E k \in {"built", "handed"} : NavAnswer(k)
    ELSE (\E k \in {"page", "whole", "fail"} : Answer(o, k)) \/ Settle(o)

NeverCancels ==
    [][P!NeverCancels(NavOut,
        nav'.kind \in {"loading", "built", "handed"} \/ last'.kind \in {"in", "kept"},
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

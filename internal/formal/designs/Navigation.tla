---- MODULE Navigation ----
\* The SPA router's navigations (packages/core/src/runtime/router.ts: SpaRouter.navigate,
\* #on_click, #joins, #on_pop, supersede, hand_off, RouterHistory; router-nav.ts: navigate). It
\* moves the navigation machine, read from its generated module.
\*
\* The visitor clicks a link, or steps Back or Forward (the app's steps, at the top of a task). A
\* click on the address in flight joins it. A click on the address bar's page refreshes it in place
\* (a navigation that replaces its entry). A click on the page on screen while the address bar is
\* elsewhere (a Back's load is out) calls the load off and writes the page's address as a new
\* entry. Any other click claims a navigation, which pushes an entry once its page goes in. A click
\* whose beforeNavigate guard cancels does nothing. Back and Forward move the browser's entry
\* first; one onto the page on screen calls off what is in flight and goes back to that entry, and
\* any other claims a navigation to the entry's page.
\*
\* A claim loads the navigation code (here always in: one step, before any task) and fetches the
\* page (the network's step): a page the router renders is built and waits for its swap (the view
\* transition's update callback, the browser's step); anything else goes to the browser
\* (`hand_off`), which keeps this page on screen (a download, a 204). The swap puts the page in and
\* writes its entry: a new one after the browser's, the browser's own at the new address, or the
\* entry a Back or Forward stepped to. A newer claim leaves the visit: its fetch is aborted, and a
\* swap it already waits for still runs, later, as the browser calls it.
\*
\* Not modelled: the navigation code's first download (two clicks while it loads: router-claim-
\* superseded.test.ts holds it), a swap with no view transition (the same commit, with no wait
\* before it), entries the app writes (`history.pushState`, `replaceState`: #2436, #2444) and hash
\* links, a Back or Forward whose page is not the router's (the browser loads it whole, so the
\* document is gone), a guard that cancels a Back or Forward, the after hooks as app code (a
\* navigation started inside one), the scroll a Back or Forward holds, form continuity, the soft
\* refresh, and a page's stylesheets and seeds.
EXTENDS Prelude, Planted

CONSTANTS Pages, MaxSteps

Machine == INSTANCE Machine_core_navigation_navigation WITH state <- "idle", stopped <- FALSE

\* The machine's state for each kind: a page built and waiting for its swap is still loading.
M(k) == IF k = "built" THEN "loading" ELSE k

\* screen: the page on screen. hist: the browser's entries, by address; at: the one the browser is
\* on; cur: the router's entry of the page on screen. nav: the navigation in flight: its kind
\* (idle, claimed, loading, built), its page, how it writes history (push, replace, pop), why it
\* started (link, refresh, pop), the entry a pop goes to, and whether it went to the browser.
\* stale: the pages of visits left while their swap waited, in order. steps: the app's steps
\* taken. last: the last step, by kind, and the page it was about. given: the last navigation that
\* went to the browser left its address bar off the page on screen (it kept the page where the
\* address bar was: after a Back whose load was out, the Back's entry), and no step since put the
\* page on screen back on the browser's entry (a swap, a click on the page on screen, a Back or
\* Forward onto it): the docs promise no address there.
VARIABLES screen, hist, at, cur, nav, stale, steps, last, given

vars == <<screen, hist, at, cur, nav, stale, steps, last, given>>

P == INSTANCE NavigationPromise

Idle == [kind |-> "idle", to |-> "", move |-> "", why |-> "", pop |-> 0, handed |-> FALSE]

Init ==
    /\ \E p \in Pages : screen = p /\ hist = <<p>>
    /\ at = 1
    /\ cur = 1
    /\ nav = Idle
    /\ stale = <<>>
    /\ steps = 0
    /\ last = [kind |-> "none", t |-> ""]
    /\ given = FALSE

\* Every move of the navigation is along an arrow of its machine.
Arrows == M(nav'.kind) # M(nav.kind) => M(nav'.kind) \in Machine!Steps[M(nav.kind)]

\* A task begins (the app's step, or the browser's): never while a claim waits for the code already
\* in, a few microtasks.
Quiet == nav.kind # "claimed"

\* The navigation in flight has an address (`nav_target`).
Active == nav.kind \in {"loading", "built"}

\* The visit in flight is left: its fetch is aborted; a swap it waits for stays out, stale.
Left == IF nav.kind = "built" THEN Append(stale, nav.to) ELSE stale

\* A new visit claims: the one in flight is left.
Claim(t, move, why, pop) ==
    /\ nav' = [kind |-> "claimed", to |-> t, move |-> move, why |-> why, pop |-> pop,
               handed |-> FALSE]
    /\ stale' = Left

\* The visitor clicks a link to t, and no guard cancels.
Click(t) ==
    /\ Quiet
    /\ steps < MaxSteps
    /\ steps' = steps + 1
    /\ IF Active /\ nav.to = t /\ ~Bug("no_join")
       THEN /\ last' = [kind |-> "join", t |-> t]
            /\ UNCHANGED <<screen, hist, at, cur, nav, stale, given>>
       ELSE IF t = hist[at]
       THEN /\ Claim(t, IF Bug("refresh_pushes") THEN "push" ELSE "replace", "refresh", 0)
            /\ last' = [kind |-> "refresh", t |-> t]
            /\ UNCHANGED <<screen, hist, at, cur, given>>
       ELSE IF t = hist[cur]
       THEN /\ nav' = Idle
            /\ stale' = Left
            /\ hist' = Append(SubSeq(hist, 1, at), t)
            /\ at' = at + 1
            /\ cur' = at + 1
            /\ last' = [kind |-> "same", t |-> t]
            /\ given' = FALSE
            /\ UNCHANGED screen
       ELSE /\ Claim(t, "push", "link", 0)
            /\ last' = [kind |-> "link", t |-> t]
            /\ UNCHANGED <<screen, hist, at, cur, given>>
    /\ Arrows

\* The visitor clicks a link to t, and a beforeNavigate guard cancels (a click that joins the
\* navigation in flight asks no guard).
Cancel(t) ==
    /\ Quiet
    /\ steps < MaxSteps
    /\ ~(Active /\ nav.to = t)
    /\ steps' = steps + 1
    /\ last' = [kind |-> "cancel", t |-> t]
    /\ IF Bug("cancel_supersedes")
       THEN /\ nav' = Idle
            /\ stale' = Left
       ELSE UNCHANGED <<nav, stale>>
    /\ IF Bug("cancel_writes_address")
       THEN /\ hist' = Append(SubSeq(hist, 1, at), t)
            /\ at' = at + 1
       ELSE UNCHANGED <<hist, at>>
    /\ UNCHANGED <<screen, cur, given>>
    /\ Arrows

\* The browser steps to entry i (Back or Forward), then the router hears it (`#on_pop`).
Pop(i) ==
    /\ at' = i
    /\ IF hist[i] = hist[cur]
       THEN /\ IF Bug("pop_keeps_load")
               THEN UNCHANGED <<nav, stale>>
               ELSE /\ nav' = Idle
                    /\ stale' = Left
            /\ cur' = i
            /\ last' = [kind |-> "back_here", t |-> hist[i]]
            /\ given' = FALSE
            /\ UNCHANGED <<screen, hist>>
       ELSE /\ Claim(hist[i], "pop", "pop", i)
            /\ last' = [kind |-> "pop", t |-> hist[i]]
            /\ UNCHANGED <<screen, hist, cur, given>>

Back ==
    /\ Quiet
    /\ steps < MaxSteps
    /\ at > 1
    /\ steps' = steps + 1
    /\ Pop(at - 1)
    /\ Arrows

Forward ==
    /\ Quiet
    /\ steps < MaxSteps
    /\ at < Len(hist)
    /\ steps' = steps + 1
    /\ Pop(at + 1)
    /\ Arrows

App ==
    \/ \E t \in Pages : Click(t)
    \/ \E t \in Pages : Cancel(t)
    \/ Back
    \/ Forward

\* The navigation code is in: the claim fetches its page.
Chunk ==
    /\ nav.kind = "claimed"
    /\ nav' = [nav EXCEPT !.kind = "loading"]
    /\ last' = [kind |-> "chunk", t |-> nav.to]
    /\ UNCHANGED <<screen, hist, at, cur, stale, steps, given>>
    /\ Arrows

\* The fetch lands: a page the router renders (`page`), built and waiting for its swap, or
\* anything else, which goes to the browser.
Answer(page) ==
    /\ nav.kind = "loading"
    /\ ~nav.handed
    /\ page \/ nav.move # "pop"
    /\ nav' = IF page THEN [nav EXCEPT !.kind = "built"]
              ELSE IF Bug("handoff_keeps_loading") THEN [nav EXCEPT !.handed = TRUE]
              ELSE Idle
    /\ last' = [kind |-> IF page THEN "page" ELSE "handed", t |-> nav.to]
    /\ given' = IF page THEN given ELSE at # cur
    /\ UNCHANGED <<screen, hist, at, cur, stale, steps>>
    /\ Arrows

\* The swap: the page goes in and its entry is written.
Swap ==
    /\ nav.kind = "built"
    /\ IF Bug("refetch_on_swap")
       THEN /\ nav' = [nav EXCEPT !.kind = "loading"]
            /\ UNCHANGED <<screen, hist, at, cur, given>>
       ELSE /\ screen' = nav.to
            /\ nav' = Idle
            /\ given' = FALSE
            /\ CASE nav.move = "push" ->
                      /\ hist' = Append(SubSeq(hist, 1, at), nav.to)
                      /\ at' = at + 1
                      /\ cur' = at + 1
                 [] nav.move = "replace" ->
                      /\ hist' = [hist EXCEPT ![at] = nav.to]
                      /\ cur' = at
                      /\ UNCHANGED at
                 [] OTHER ->
                      /\ hist' = [hist EXCEPT ![at] = nav.to]
                      /\ cur' = IF Bug("pop_forgets_entry") THEN cur ELSE nav.pop
                      /\ UNCHANGED at
    /\ last' = [kind |-> "swap", t |-> nav.to]
    /\ UNCHANGED <<stale, steps>>
    /\ Arrows

\* A swap a left visit waited for runs (a task of the browser's: never while a claim's microtasks
\* run): its commit is refused.
LateSwap ==
    /\ Quiet
    /\ stale # <<>>
    /\ stale' = Tail(stale)
    /\ IF Bug("late_lands") THEN screen' = Head(stale) ELSE UNCHANGED screen
    /\ last' = [kind |-> "late", t |-> Head(stale)]
    /\ UNCHANGED <<hist, at, cur, nav, steps, given>>

\* What is owed: the navigation in flight goes on (its code, its fetch, its swap), and each swap a
\* left visit waited for runs.
Owers == {"nav", "late"}
Busy(o) == IF o = "nav" THEN nav.kind # "idle" ELSE stale # <<>>
OwedBy(o) ==
    IF o = "nav" THEN Chunk \/ (\E page \in BOOLEAN : Answer(page)) \/ Swap ELSE LateSwap

OnlyNewest == [][P!OnlyNewest(screen' # screen, nav.kind = "built" /\ screen' = nav.to)]_vars
UnderItsAddress == nav.kind = "idle" /\ ~given => P!UnderItsAddress(hist[at], screen, cur = at)
Joins ==
    [][(Active /\ last'.kind \in {"join", "refresh", "same", "link"} /\ last'.t = nav.to /\
        steps' = steps + 1) => P!Joins(nav' = nav)]_vars
AsIfNever ==
    [][last'.kind = "cancel" /\ steps' = steps + 1 =>
        P!AsIfNever(nav' = nav, <<screen', hist', at', cur'>> = <<screen, hist, at, cur>>)]_vars
InPlace ==
    [][(nav.kind = "built" /\ nav.why = "refresh" /\ screen' = nav.to /\ nav'.kind = "idle") =>
        P!InPlace(Len(hist), Len(hist'))]_vars
Settles == ~P!Settles(nav.kind # "idle") ~> P!Settles(nav.kind # "idle")
====

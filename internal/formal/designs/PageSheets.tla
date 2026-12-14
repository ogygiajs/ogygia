---- MODULE PageSheets ----
\* Page sheets across the SPA router's navigations (packages/core/src/runtime/router-nav.ts: the
\* build's wait for the page restorer, `restorer_in`, and the commit's `merge_head`; the restorer's
\* head step and `sheet_for` in packages/rewrite/src/restore.ts).
\*
\* Each page lists one page sheet of its own (`<style data-og-head>`, keyed by the page), and one
\* element whose shadow root names it. The page on screen holds its sheet in the page's head, owned
\* by the page. A deferred region on the page may bring the sheet of any page: the restorer lifts it
\* into the page's head, unowned, unless a copy is there already. The visitor clicks a link to the
\* other page (the fetch goes out); the app may call the navigation off (`goto` to the page on
\* screen, which stays on it). The page's answer comes (a step of the world's): the build waits for the page's
\* restorer when it is still loading, and gives the navigation to the browser (a full page load)
\* when the restorer failed to load. While it waits, the restorer may land (the build goes on) or
\* fail (the browser takes the navigation), or the wait's 3 s timer fires (the browser takes it).
\* The restorer, run over the incoming page, keeps that page's sheets in its own head and finds
\* each element's sheet there. Then the page goes in (the commit, a step of the world's: the build
\* waits a task first): the page's head takes the incoming page's sheet, unless a copy is there
\* already, and lets the sheet of the page left go when the page owned it. Once the browser has the
\* navigation, its full load of the next page is out of this design: nothing more happens.
\*
\* Not modelled: stylesheet links (preloaded inert before the swap: their own rules), a sheet a
\* deferred region places itself through the runtime (`place_sheet`, owned by the page), a region
\* answer that comes while a navigation is out, the restorer's `:is()`-free selector itself (only an
\* older engine tells it apart: rewrite's restore tests read the script), a template and a style
\* under one key (the commit tells them apart by element: router-nav-claims.test.ts), the view
\* transition, and Back or Forward (the same build and commit as a click).
EXTENDS Prelude, Planted

CONSTANTS Pages, MaxNavs, MaxHoles

\* screen: the page on screen. live: by page sheet, its copies in the page's head: owned by the page
\* (`page`), lifted by a deferred region (`hole`), or brought by an incoming page before its swap
\* (`early`). nav: the navigation's phase (`idle`, `fetch`, `wait` for the restorer, `built` and held
\* a task before its commit), the page it goes to, whether the restorer ran over that page, and
\* whether it found the page's sheet. restorer: the page's restorer (`in`, `loading`, `failed`).
\* given: the page given to the browser ("none" while the router has it). cached: the sheets the
\* restorer found once (it keeps each). styled: the element on screen has its page's sheet. navs,
\* holes: clicks and deferred regions so far. last: the last step. laps: the wait's timer re-armed
\* (only with rearms, a flag it flips).
VARIABLES screen, live, nav, restorer, given, cached, styled, navs, holes, last, laps

vars == <<screen, live, nav, restorer, given, cached, styled, navs, holes, last, laps>>

P == INSTANCE PageSheetsPromise

Idle(p) == [phase |-> "idle", to |-> p, restored |-> FALSE, found |-> FALSE]

Copies(k) == live[k].page + live[k].hole + live[k].early

Last(k) == [kind |-> k, sheet |-> "none"]

Init ==
    /\ screen \in Pages
    /\ live = [k \in Pages |-> [page |-> IF k = screen THEN 1 ELSE 0, hole |-> 0, early |-> 0]]
    /\ nav = Idle(screen)
    /\ restorer \in {"in", "loading"}
    /\ given = "none"
    /\ cached = {screen}
    /\ styled = TRUE
    /\ navs = 0
    /\ holes = 0
    /\ last = Last("start")
    /\ laps = FALSE

\* The restorer runs over the incoming page t: its head step keeps the page's sheets in the page's
\* own head (with into_live, it moves them into the head of the page on screen when that holds no
\* copy), and `sheet_for` finds each element's sheet (with looks_live_only, only one it found before
\* or the head of the page on screen holds).
Restored(t) ==
    LET found == IF Bug("looks_live_only") THEN t \in cached \/ Copies(t) > 0 ELSE TRUE
    IN /\ nav' = [phase |-> "built", to |-> t, restored |-> TRUE, found |-> found]
       /\ cached' = IF found THEN cached \cup {t} ELSE cached
       /\ live' =
            IF Bug("into_live") /\ Copies(t) = 0
            THEN [live EXCEPT ![t].early = 1]
            ELSE live

\* The browser takes the navigation: a full page load of the page it went to.
GivenUp ==
    /\ given' = nav.to
    /\ nav' = Idle(screen)

\* The visitor clicks a link to page t.
Click(t) ==
    /\ given = "none"
    /\ nav.phase = "idle"
    /\ navs < MaxNavs
    /\ t # screen
    /\ nav' = [phase |-> "fetch", to |-> t, restored |-> FALSE, found |-> FALSE]
    /\ navs' = navs + 1
    /\ last' = Last("click")
    /\ UNCHANGED <<screen, live, restorer, given, cached, styled, holes, laps>>

\* The app calls `goto` to the page on screen: the navigation out is called off.
Cancel ==
    /\ given = "none"
    /\ nav.phase # "idle"
    /\ nav' = Idle(screen)
    /\ last' = Last("cancel")
    /\ UNCHANGED <<screen, live, restorer, given, cached, styled, navs, holes, laps>>

\* A deferred region on the page brings page t's sheet: the restorer lifts it into the page's head,
\* or drops it when a copy is there already.
Hole(t) ==
    /\ given = "none"
    /\ holes < MaxHoles
    /\ holes' = holes + 1
    /\ live' = IF Copies(t) = 0 THEN [live EXCEPT ![t].hole = 1] ELSE live
    /\ last' = [kind |-> "hole", sheet |-> t]
    /\ UNCHANGED <<screen, nav, restorer, given, cached, styled, navs, laps>>

\* The incoming page's answer: with the restorer in, it runs; still loading, the build waits for it;
\* failed, the browser takes the navigation (with fail_goes_on, the page goes on unrestored).
Answer ==
    /\ given = "none"
    /\ nav.phase = "fetch"
    /\ CASE restorer = "in" -> Restored(nav.to) /\ UNCHANGED given
         [] restorer = "loading" ->
                /\ nav' = [nav EXCEPT !.phase = "wait"]
                /\ UNCHANGED <<given, cached, live>>
         [] OTHER ->
                IF Bug("fail_goes_on")
                THEN /\ nav' = [nav EXCEPT !.phase = "built"]
                     /\ UNCHANGED <<given, cached, live>>
                ELSE GivenUp /\ UNCHANGED <<cached, live>>
    /\ last' = Last("answer")
    /\ UNCHANGED <<screen, restorer, styled, navs, holes, laps>>

\* The page's restorer loads: a build waiting for it goes on.
Lands ==
    /\ given = "none"
    /\ restorer = "loading"
    /\ restorer' = "in"
    /\ IF nav.phase = "wait"
       THEN Restored(nav.to)
       ELSE UNCHANGED <<nav, cached, live>>
    /\ last' = Last("lands")
    /\ UNCHANGED <<screen, given, styled, navs, holes, laps>>

\* The page's restorer fails to load: a build waiting for it gives the navigation to the browser
\* (with fail_goes_on, the page goes on unrestored).
Fails ==
    /\ given = "none"
    /\ restorer = "loading"
    /\ restorer' = "failed"
    /\ IF nav.phase = "wait"
       THEN IF Bug("fail_goes_on")
            THEN /\ nav' = [nav EXCEPT !.phase = "built"]
                 /\ UNCHANGED given
            ELSE GivenUp
       ELSE UNCHANGED <<nav, given>>
    /\ last' = Last("fails")
    /\ UNCHANGED <<screen, live, cached, styled, navs, holes, laps>>

\* The page goes in: the page's head takes its sheet unless a copy is there (with
\* doubles_hole_sheet, it adds its own beside one a deferred region lifted), and lets the sheet the
\* page left owned go.
Commit ==
    /\ given = "none"
    /\ nav.phase = "built"
    /\ LET t == nav.to
       IN /\ screen' = t
          /\ live' =
                [k \in Pages |->
                    IF k = screen THEN [live[k] EXCEPT !.page = 0]
                    ELSE IF k = t /\ (Copies(t) = 0 \/ (live[t].hole > 0 /\ Bug("doubles_hole_sheet")))
                    THEN [live[k] EXCEPT !.page = @ + 1]
                    ELSE live[k]]
          /\ styled' = (nav.restored /\ nav.found)
          /\ nav' = Idle(t)
    /\ last' = Last("commit")
    /\ UNCHANGED <<restorer, given, cached, navs, holes, laps>>

App ==
    \/ \E t \in Pages : Click(t)
    \/ Commit
    \/ Answer
    \/ Lands
    \/ Fails
    \/ \E t \in Pages : Hole(t)
    \/ Cancel

\* The wait's 3 s timer fires: the browser takes the navigation (with no_timer, it never fires; with
\* rearms, it waits another 3 s; with drops_on_timeout, the navigation just ends).
Timeout ==
    /\ nav.phase = "wait"
    /\ ~Bug("no_timer")
    /\ IF Bug("rearms")
       THEN /\ laps' = ~laps
            /\ UNCHANGED <<nav, given>>
       ELSE IF Bug("drops_on_timeout")
       THEN /\ nav' = Idle(screen)
            /\ UNCHANGED <<given, laps>>
       ELSE GivenUp /\ UNCHANGED laps
    /\ last' = Last("timeout")
    /\ UNCHANGED <<screen, live, restorer, cached, styled, navs, holes>>

\* What is owed: a wait for the restorer ends.
Owers == {"wait"}
Busy(o) == nav.phase = "wait"
OwedBy(o) == Timeout

\* The navigation's restorer did not come: its wait ended by the timer or a failed load, or its
\* answer came once the load had failed.
WithoutRestorer ==
    \/ nav.phase = "wait" /\ last'.kind \in {"timeout", "fails"}
    \/ nav.phase = "fetch" /\ last'.kind = "answer" /\ restorer = "failed"

InOwnHead == \A k \in Pages : P!InOwnHead(live[k].early > 0, screen = k)
OneCopy == \A k \in Pages : P!OneCopy(Copies(k))
Finds == P!Finds(styled)
FullLoad == [][P!FullLoad(WithoutRestorer, given' = nav.to)]_vars
Ends == P!Waiting(nav.phase = "wait") ~> P!Settled(nav.phase = "wait")
====

---- MODULE DevtoolsDock ----
\* The devtools dock on the dev server, and its Page tab (packages/devtools/src/devtools/ui.ts: the
\* launcher and the dock's load; Devtools.svelte: the window, its tabs and its refresh;
\* PageTab.svelte: the Page tab's read of what the page measured).
\*
\* The page loads with the launcher's button up and the dock's code not in. Once the page is idle,
\* the dev server's own load of the dock's code starts (a step of the world's), unless a click
\* started one first. The visitor clicks the launcher: while the code is not in, the click asks for
\* it and for the dock to open as it comes; once the dock is in, a click opens or closes its window.
\* The code's download lands (the dock mounts, open when it was asked for) or fails (the button
\* comes back, and the next click asks again). The open window shows one tab: the Lens tab first;
\* the visitor presses another. While the window is open, a refresh runs (every 0.7 s, owed): the
\* tab on screen reads the page again. Meanwhile the page measures more (a finding comes), and the
\* SPA router swaps in another page (the measures start again from the swap). The Page tab reads
\* the page as it comes on screen and at each refresh, and shows the page's measures since its
\* last swap, and which page it is.
\*
\* Not modelled: Alt+O (the same click), the close button (the same close as a click), a press the
\* dock's code lands under (e2e/devtools.spec.ts), a dock left open as the page loads (a load like
\* the dev server's, asked for), a build's lazy dock and the devtools switch, an island's card
\* (it replaces the tab until *back*), the other tabs' content, and the styles and cache checks the
\* Page tab runs as it opens, a dock with `csr = true` (its Page tab alone), and a page with no
\* beacon, an unmeasured page or a failed read (the beacon is always present in the rig).
EXTENDS Prelude, Planted

CONSTANTS Pages, Tabs, MaxClicks, MaxMeasures, MaxNavs

\* dock: the launcher's machine (`button`, `loading`, `mounted`). idle: the dev server's own load
\* is still to come. want: the dock opens as its code comes. asked: the visitor clicked since the
\* code was last asked for (what the promise reads; the design's own `want` is how the code keeps
\* it). open: the window is open. loops: refreshes running. tab: the tab on screen. page: the page
\* on screen; moved: the router swapped a page in. measures: what the page measured since its
\* last swap. shown: whether the Page tab is on screen, and the view it read last. clicks, navs:
\* the visitor's clicks and the router's swaps so far. last: the last step.
VARIABLES dock, idle, want, asked, open, loops, tab, page, moved, measures, shown, clicks, navs,
          last

vars == <<dock, idle, want, asked, open, loops, tab, page, moved, measures, shown, clicks, navs,
          last>>

P == INSTANCE DevtoolsDockPromise

\* What the Page tab reads of the page now.
View == [page |-> page, moved |-> moved, measures |-> measures]

Blank == [page |-> "none", moved |-> FALSE, measures |-> 0]

Off == [on |-> FALSE, view |-> Blank]

\* The tab t, as it comes on screen: the Page tab reads the page at once.
Showing(t) == IF t = "page" THEN [on |-> TRUE, view |-> View] ELSE Off

\* The Page tab is the tab on screen in the open dock.
PagePressed == dock = "mounted" /\ open /\ tab = "page"

Last(k) == [kind |-> k, to |-> "none"]

Init ==
    /\ dock = "button"
    /\ idle = TRUE
    /\ want = FALSE
    /\ asked = FALSE
    /\ open = FALSE
    /\ loops = 0
    /\ tab = "lens"
    /\ page \in Pages
    /\ moved = FALSE
    /\ measures = 0
    /\ shown = Off
    /\ clicks = 0
    /\ navs = 0
    /\ last = Last("start")

\* The page is idle: the dev server's own load of the dock's code starts.
Idle ==
    /\ dock = "button"
    /\ idle
    /\ dock' = "loading"
    /\ idle' = FALSE
    /\ last' = Last("idle")
    /\ UNCHANGED <<want, asked, open, loops, tab, page, moved, measures, shown, clicks, navs>>

\* The visitor clicks the launcher. Before the code is in, it asks for it (with click_lost, a click
\* while it loads is not kept); once the dock is in, it opens or closes the window (with
\* close_keeps_loop, the refresh goes on once it is closed).
Click ==
    /\ clicks < MaxClicks
    /\ clicks' = clicks + 1
    /\ last' = Last("click")
    /\ CASE dock = "button" ->
                /\ dock' = "loading"
                /\ idle' = FALSE
                /\ want' = TRUE
                /\ asked' = TRUE
                /\ UNCHANGED <<open, loops, shown>>
         [] dock = "loading" ->
                /\ want' = IF Bug("click_lost") THEN want ELSE TRUE
                /\ asked' = TRUE
                /\ UNCHANGED <<dock, idle, open, loops, shown>>
         [] OTHER ->
                /\ open' = ~open
                /\ loops' =
                      IF open THEN (IF Bug("close_keeps_loop") THEN loops ELSE 0)
                      ELSE IF loops = 0 THEN 1 ELSE loops
                /\ shown' = IF open THEN Off ELSE Showing(tab)
                /\ UNCHANGED <<dock, idle, want, asked>>
    /\ UNCHANGED <<tab, page, moved, measures, navs>>

\* The dock's code lands: the dock mounts on the Lens tab, open when it was asked for (with
\* idle_opens, open whatever was asked), its refresh started as it opens (with double_loop, twice;
\* with no_loop_on_start, not at all).
Lands ==
    /\ dock = "loading"
    /\ LET opens == want \/ Bug("idle_opens")
       IN /\ open' = opens
          /\ loops' =
                IF ~opens THEN 0
                ELSE IF Bug("no_loop_on_start") THEN 0
                ELSE IF Bug("double_loop") THEN 2
                ELSE 1
    /\ dock' = "mounted"
    /\ want' = FALSE
    /\ asked' = FALSE
    /\ last' = Last("lands")
    /\ UNCHANGED <<idle, tab, page, moved, measures, shown, clicks, navs>>

\* The dock's code fails to download: the button comes back as it was (with fail_sticks, it stays
\* loading, and asks nothing more).
Fails ==
    /\ dock = "loading"
    /\ dock' = IF Bug("fail_sticks") THEN "loading" ELSE "button"
    /\ want' = FALSE
    /\ asked' = FALSE
    /\ last' = Last("fails")
    /\ UNCHANGED <<idle, open, loops, tab, page, moved, measures, shown, clicks, navs>>

\* The visitor presses tab t in the open dock: it comes on screen (with tab_lost, the press marks
\* the tab and the tab on screen stays).
Press(t) ==
    /\ dock = "mounted"
    /\ open
    /\ tab # t
    /\ tab' = t
    /\ shown' = IF Bug("tab_lost") THEN shown ELSE Showing(t)
    /\ last' = [kind |-> "press", to |-> t]
    /\ UNCHANGED <<dock, idle, want, asked, open, loops, page, moved, measures, clicks, navs>>

\* The page measures more: a finding comes.
Measure ==
    /\ measures < MaxMeasures
    /\ measures' = measures + 1
    /\ last' = Last("measure")
    /\ UNCHANGED <<dock, idle, want, asked, open, loops, tab, page, moved, shown, clicks, navs>>

\* The SPA router swaps in page p: what the page measured starts again.
Navigate(p) ==
    /\ navs < MaxNavs
    /\ p # page
    /\ page' = p
    /\ moved' = TRUE
    /\ measures' = 0
    /\ navs' = navs + 1
    /\ last' = [kind |-> "navigate", to |-> p]
    /\ UNCHANGED <<dock, idle, want, asked, open, loops, tab, shown, clicks>>

App ==
    \/ Idle
    \/ Click
    \/ Lands
    \/ Fails
    \/ \E t \in Tabs : Press(t)
    \/ Measure
    \/ \E p \in Pages : Navigate(p)

\* The refresh: the tab on screen reads the page again (with reads_once, the Page tab keeps the view
\* it read as it came on screen).
Refresh ==
    /\ dock = "mounted"
    /\ open
    /\ loops > 0
    /\ shown' =
          IF tab = "page" /\ ~Bug("reads_once") THEN [on |-> TRUE, view |-> View] ELSE shown
    /\ last' = IF shown' = shown THEN last ELSE Last("refresh")
    /\ UNCHANGED <<dock, idle, want, asked, open, loops, tab, page, moved, measures, clicks, navs>>

\* What is owed: the Page tab on screen reads the page as it is now.
Owers == {"refresh"}
Busy(o) == PagePressed /\ shown.view # View
OwedBy(o) == Refresh

OpensAsAsked == [][(dock = "loading" /\ dock' = "mounted") => P!OpensAsAsked(asked, open')]_vars
AsksAgain == [][P!AsksAgain(dock = "loading" /\ last'.kind = "fails", dock' = "button")]_vars
OneLoop == P!OneLoop(loops, open)
Shown == P!Shown(PagePressed, shown.on)
Current == ~P!Current(PagePressed, shown.view, View) ~> P!Current(PagePressed, shown.view, View)
====

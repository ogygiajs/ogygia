---- MODULE FormContinuity ----
\* Form continuity (packages/core/src/runtime/form-continuity.ts, called by the SPA router's commit
\* in router-nav.ts): a field the visitor changed in an island is kept when they leave the page,
\* and given back when a navigation lands on that page again.
\*
\* Each page has one island with one field, the same island on every page (so a field kept under
\* one page could land in another's: the worst case). The visitor types into the field, or clears it
\* back to what the server sent, whether its island is hydrated or still waking (the server's markup
\* takes input before the island wakes, and `snapshot_forms` saves it all the same). The visitor clicks a link to a page;
\* the server's answer may redirect it to another page (the page it lands on). Then the page goes in
\* (the router's commit, one step: the network's answer and the commit that follows it are the
\* world's, so nothing here owes them): the field of the page left is saved under that page's path
\* and query, or the page's saved field is dropped when the field holds what the server sent; the
\* body is swapped; and the restore is armed for the page it lands on: an island hydrated as the
\* page goes in gets its field back at once, and, when the page has a field saved, the restore
\* window opens, so an island that wakes later gets it back too, unless the visitor changed its field
\* since the server sent it, until the window's timer closes it (`RESTORE_WINDOW_MS`) or the visitor
\* leaves the page. An island wakes on its own trigger, which may
\* never come: a step of the app's.
\*
\* Not modelled: which fields are kept (the kinds, secrets and `autocomplete`: unit tests in
\* form-continuity-*.test.ts), which island and which copy of it a field goes back to (by its
\* component and copy: form-restore-region-identity.test.ts), the input and change events a restore
\* fires (app code), the twenty pages the store keeps, the morph that keeps an island live across
\* the swap with its field (the swap here always brings the page's own markup), an island that says
\* `ogygia:hydrated` again (a remount: a second wake, the same check), a navigation handed to the browser (its next page loads whole, with no
\* fields kept), a click while a navigation is out, a soft refresh (it merges the head and the
\* data, not the body), and a Back or Forward (the same commit as a click).
EXTENDS Prelude, Planted

CONSTANTS Pages, MaxTypes, MaxNavs

\* screen: the page on screen. field: its field's value (0: what the server sent; n > 0: the nth
\* value the visitor typed). island: its island, "waking" or "live" (hydrated). nav: the click out
\* (`out`), the page asked (`to`) and the page it lands on (`lands`). navs, types: clicks and values
\* typed so far. store: by page, the field saved (0: none). left: by page, the field's value when the
\* visitor last left it (0 when never). window: the restore window, its page and the field it gives
\* back. last: the last step and what it gave back to a field ({} when nothing). laps: the window's
\* timer re-armed (only with rearms, a flag it flips).
VARIABLES screen, field, island, nav, navs, types, store, left, window, last, laps

vars == <<screen, field, island, nav, navs, types, store, left, window, last, laps>>

P == INSTANCE FormContinuityPromise

NoWindow == [open |-> FALSE, page |-> "", rec |-> 0]

Init ==
    /\ screen \in Pages
    /\ field = 0
    /\ island \in {"waking", "live"}
    /\ nav = [out |-> FALSE, to |-> screen, lands |-> screen]
    /\ navs = 0
    /\ types = 0
    /\ store = [p \in Pages |-> 0]
    /\ left = [p \in Pages |-> 0]
    /\ window = NoWindow
    /\ last = [kind |-> "start", gave |-> {}]
    /\ laps = FALSE

\* The store with page p's field, value v, saved: a field that holds what the server sent drops
\* what was saved (with path_only, every page shares one key: a path with its query dropped; with
\* keeps_stale, what was saved stays).
Save(p, v) ==
    [q \in Pages |->
        IF q = p \/ Bug("path_only")
        THEN IF v = 0 /\ Bug("keeps_stale") THEN store[q] ELSE v
        ELSE store[q]]

\* The visitor types a new value into the field, its island hydrated or still waking.
Type ==
    /\ types < MaxTypes
    /\ types' = types + 1
    /\ field' = types + 1
    /\ last' = [kind |-> "type", gave |-> {}]
    /\ UNCHANGED <<screen, island, nav, navs, store, left, window, laps>>

\* The visitor puts the field back to what the server sent.
Clear ==
    /\ field # 0
    /\ field' = 0
    /\ last' = [kind |-> "clear", gave |-> {}]
    /\ UNCHANGED <<screen, island, nav, navs, types, store, left, window, laps>>

\* The visitor clicks a link to page t; the server's answer lands on page d (a redirect when d is
\* not t). With snapshots_at_click, the field is saved now, not as the page goes.
Click(t, d) ==
    /\ ~nav.out
    /\ navs < MaxNavs
    /\ nav' = [out |-> TRUE, to |-> t, lands |-> d]
    /\ navs' = navs + 1
    /\ store' = IF Bug("snapshots_at_click") THEN Save(screen, field) ELSE store
    /\ last' = [kind |-> "click", gave |-> {}]
    /\ UNCHANGED <<screen, field, island, types, left, window, laps>>

\* The page lands: the field left is saved, the body swapped (its island hydrated already, `live`,
\* or waking), and the restore armed for the page it lands on: a hydrated island gets the saved
\* field at once, and a page with a field saved opens the window (closing the one before it; with
\* window_outlives_page, a page with none leaves the old window open).
Land(live) ==
    /\ nav.out
    /\ LET d == nav.lands
           kept == IF Bug("snapshots_at_click") THEN store ELSE Save(screen, field)
           rec == kept[IF Bug("restores_asked") THEN nav.to ELSE d]
           now == live /\ rec # 0 /\ ~Bug("skips_hydrated")
       IN /\ store' = kept
          /\ left' = [left EXCEPT ![screen] = field]
          /\ screen' = d
          /\ island' = IF live THEN "live" ELSE "waking"
          /\ field' = IF now THEN rec ELSE 0
          /\ window' =
                IF rec # 0 THEN [open |-> TRUE, page |-> d, rec |-> rec]
                ELSE IF Bug("window_outlives_page") THEN window
                ELSE NoWindow
          /\ last' = [kind |-> "land", gave |-> IF now THEN {rec} ELSE {}]
    /\ nav' = [nav EXCEPT !.out = FALSE]
    /\ UNCHANGED <<navs, types, laps>>

\* The island on screen wakes (its `ogygia:hydrated`): while the window is open, it gets the
\* window's field, unless the visitor changed the field since the server sent it (with
\* misses_waking, never; with late_restore, also once the window closed; with overwrites_typed,
\* over what the visitor typed).
Wake ==
    /\ island = "waking"
    /\ LET give ==
            /\ IF Bug("misses_waking") THEN FALSE
               ELSE IF Bug("late_restore") THEN window.rec # 0
               ELSE window.open
            /\ field = 0 \/ Bug("overwrites_typed")
       IN /\ field' = IF give THEN window.rec ELSE field
          /\ last' = [kind |-> "wake", gave |-> IF give THEN {window.rec} ELSE {}]
    /\ island' = "live"
    /\ UNCHANGED <<screen, nav, navs, types, store, left, window, laps>>

App ==
    \/ Type
    \/ Clear
    \/ \E t, d \in Pages : Click(t, d)
    \/ \E live \in BOOLEAN : Land(live)
    \/ Wake

\* The window's timer closes it (with never_closes, it never fires; with rearms, it waits another
\* while for an island still waking).
Close ==
    /\ window.open
    /\ ~Bug("never_closes")
    /\ IF Bug("rearms") /\ island = "waking"
       THEN /\ laps' = ~laps
            /\ UNCHANGED window
       ELSE /\ window' = [window EXCEPT !.open = FALSE]
            /\ UNCHANGED laps
    /\ last' = [kind |-> "close", gave |-> {}]
    /\ UNCHANGED <<screen, field, island, nav, navs, types, store, left>>

\* What is owed: an open window closes.
Owers == {"window"}
Busy(o) == window.open
OwedBy(o) == Close

\* Whether the island hydrating in this step is owed its page's field: at a wake, while the window
\* is open and the visitor left the field as the server sent it; as the page lands, when it has a
\* field saved.
Due == IF last'.kind = "wake" THEN window.open /\ field = 0 ELSE store'[screen'] # 0

\* The field on screen before this step, as the page it lands on sent it when the step lands one.
Before == IF last'.kind = "land" THEN 0 ELSE field

AsLeft == [][\A v \in last'.gave : P!AsLeft(v, left'[screen'])]_vars
WhileOpen ==
    [][P!WhileOpen(last'.kind = "wake" \/ (last'.kind = "land" /\ island' = "live"), Due,
        last'.gave # {})]_vars
\* A design rule from #2898, not a promise of the docs yet; it becomes one when the fix for #2898 adds
\* its doc line. `snapshot_forms` keeps only a field "changed" from what the server sent: a value
\* the visitor typed is theirs, so a value is given back only to a field that holds what the server
\* sent, never over newer input.
KeepsNewer == [][last'.gave # {} => Before = 0]_vars
EndsWhenLeft == P!EndsWhenLeft(window.open, window.page, screen)
Closes == P!Open(window.open) ~> P!Shut(window.open)
====

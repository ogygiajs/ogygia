---- MODULE HydrateDrain ----
\* The hydration turns (packages/core/src/runtime/schedule.ts: hydrate_turn, schedule_drain,
\* drain, drain_after, unregister_region, hydrate_started, hydrate_settled, the viewport
\* snapshot). It moves the hydrate-drain machine, read from its generated module.
\*
\* A region on the page asks for its turn once its code is in, and the drain is queued (a task).
\* The drain gives one turn per task: a region in the viewport before one out of it, each class in
\* the order the regions connected. It waits instead (its timer set) while a region that asked has
\* no viewport snapshot yet, or while the turn it would give is out of the viewport and a region in
\* the viewport still loads its code; the timer fires once the wait is over, and the wait is over
\* for every turn that waited (the code's waits are 48 ms and 1 s from each turn's ask: the model
\* does not count time). A region that leaves hands its turn back at once. Its snapshot coming in,
\* a scroll, a load in the viewport starting or ending: the app's steps.
EXTENDS Prelude, Planted

CONSTANTS N

Regions == 1..N

Drain == INSTANCE Machine_core_schedule_hydrate_drain WITH state <- "idle", stopped <- FALSE

VARIABLES on, vis, loading, turn, waited, drainer, timer

vars == <<on, vis, loading, turn, waited, drainer, timer>>

P == INSTANCE TurnPromise

DrainMay(to) == to \in Drain!Steps[drainer]

Waiting == {r \in Regions : turn[r] = "queued"}

Init ==
    /\ on = [r \in Regions |-> TRUE]
    /\ vis = [r \in Regions |-> "unknown"]
    /\ loading = [r \in Regions |-> FALSE]
    /\ turn = [r \in Regions |-> "none"]
    /\ waited = [r \in Regions |-> FALSE]
    /\ drainer = Drain!Initial
    /\ timer = FALSE

\* schedule_drain: the drain is queued, unless it is already; a wait it was in is over.
Queue ==
    IF drainer = "queued" THEN UNCHANGED <<drainer, timer>>
    ELSE DrainMay("queued") /\ drainer' = "queued" /\ timer' = FALSE

\* Something the drain rests on changed: with a turn waiting (w), the drain is queued.
Requeue(w) == IF w # {} THEN Queue ELSE UNCHANGED <<drainer, timer>>

\* r's code is in: it asks for its turn.
Asks(r) ==
    /\ on[r] /\ turn[r] = "none"
    /\ turn' = [turn EXCEPT ![r] = "queued"]
    /\ IF Bug("ask_no_drain") THEN UNCHANGED <<drainer, timer>> ELSE Queue
    /\ UNCHANGED <<on, vis, loading, waited>>

\* r leaves the page: its turn, if it waits, is handed back at once.
Leaves(r) ==
    /\ on[r]
    /\ on' = [on EXCEPT ![r] = FALSE]
    /\ turn' = IF turn[r] = "queued" /\ ~Bug("leave_keeps_turn")
               THEN [turn EXCEPT ![r] = "dropped"] ELSE turn
    /\ loading' = [loading EXCEPT ![r] = FALSE]
    /\ Requeue({q \in Regions : turn'[q] = "queued"})
    /\ UNCHANGED <<vis, waited>>

\* r's viewport snapshot comes in, or a scroll moves it in or out. Its snapshot stops at its turn.
Seen(r, where) ==
    /\ on[r] /\ turn[r] # "given" /\ vis[r] # where
    /\ vis' = [vis EXCEPT ![r] = where]
    /\ Requeue(Waiting)
    /\ UNCHANGED <<on, loading, turn, waited>>

\* r starts loading its code (hydrate_started) or is done (hydrate_settled).
LoadsCode(r) ==
    /\ on[r] /\ turn[r] = "none" /\ ~loading[r]
    /\ loading' = [loading EXCEPT ![r] = TRUE]
    /\ UNCHANGED <<on, vis, turn, waited, drainer, timer>>
LoadedCode(r) ==
    /\ loading[r]
    /\ loading' = [loading EXCEPT ![r] = FALSE]
    /\ Requeue(Waiting)
    /\ UNCHANGED <<on, vis, turn, waited>>

App ==
    \/ \E r \in Regions : Asks(r)
    \/ \E r \in Regions : Leaves(r)
    \/ \E r \in Regions, where \in {"in", "out"} : Seen(r, where)
    \/ \E r \in Regions : LoadsCode(r)
    \/ \E r \in Regions : LoadedCode(r)

Min(S) == CHOOSE r \in S : \A q \in S : r <= q
InView == {r \in Waiting : vis[r] = "in"}
Rest == Waiting \ InView
\* The turn the drain would give: the first in the viewport, else the first of the rest.
Top == IF Bug("rest_first") /\ Rest # {} THEN Min(Rest)
       ELSE IF InView # {} THEN Min(InView) ELSE Min(Rest)
Unsnapped == {r \in Waiting : vis[r] = "unknown" /\ ~waited[r]}
HeldForView == Top \notin InView /\ (\E q \in Regions : loading[q] /\ vis[q] = "in") /\ ~waited[Top]

\* The drain runs (a task): it waits, timer set, or gives one turn and queues itself again while
\* turns still wait. A region given its turn loads its code no more.
Drains ==
    /\ drainer = "queued"
    /\ DrainMay("idle")
    /\ IF Waiting = {}
       THEN drainer' = "idle" /\ UNCHANGED <<turn, loading, timer>>
       ELSE IF Unsnapped # {} \/ HeldForView
       THEN /\ "waiting" \in Drain!Steps["idle"]
            /\ drainer' = "waiting"
            /\ timer' = ~Bug("hold_forever")
            /\ UNCHANGED <<turn, loading>>
       ELSE /\ LET given == IF Bug("two_per_task") THEN Waiting ELSE {Top} IN
               /\ turn' = [r \in Regions |-> IF r \in given THEN "given" ELSE turn[r]]
               /\ loading' = [r \in Regions |-> IF r \in given THEN FALSE ELSE loading[r]]
            /\ drainer' = IF Waiting \ {Top} # {} /\ ~Bug("two_per_task") THEN "queued" ELSE "idle"
            /\ UNCHANGED timer
    /\ UNCHANGED <<on, vis, waited>>

\* Time passes for r's turn: the most it is held (for its snapshot, or for a load in the viewport)
\* is over. Time passes whatever the app does meanwhile.
Ages(r) ==
    /\ turn[r] = "queued" /\ ~waited[r]
    /\ waited' = [waited EXCEPT ![r] = TRUE]
    /\ UNCHANGED <<on, vis, loading, turn, drainer, timer>>

\* The drain's timer fires once what it waited for is over: the drain is queued.
Fires ==
    /\ drainer = "waiting" /\ timer
    /\ Unsnapped = {} /\ (Waiting # {} => ~HeldForView)
    /\ DrainMay("queued")
    /\ drainer' = "queued"
    /\ timer' = FALSE
    /\ UNCHANGED <<on, vis, loading, turn, waited>>

\* What is owed: while a turn waits, the drain gets on (it runs, its timer fires), and a drain
\* queued runs, a timer set fires; and time passes for each turn held.
Owers == {<<"drain", 0>>} \cup {<<"clock", r>> : r \in Regions}
Busy(o) == IF o[1] = "drain" THEN Waiting # {} \/ drainer = "queued" \/ timer
           ELSE turn[o[2]] = "queued" /\ ~waited[o[2]]
OwedBy(o) ==
    \/ o[1] = "drain" /\ Drains
    \/ o[1] = "drain" /\ Fires
    \/ o[1] = "clock" /\ Ages(o[2])

OnePerTask == [][P!OnePerTask({r \in Regions : turn[r] = "queued" /\ turn'[r] = "given"})]_vars
ViewportFirst == [][\A r \in Regions :
    P!ViewportFirst(turn[r] = "queued" /\ turn'[r] = "given" /\ vis[r] # "in", InView # {})]_vars
LeftHoldsNoTurn == \A r \in Regions : P!LeftHoldsNoTurn(~on[r], turn[r] = "queued")
Served == \A r \in Regions : ~P!Served(turn[r] = "queued") ~> P!Served(turn[r] = "queued")
====

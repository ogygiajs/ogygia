---- MODULE Waits ----
\* m.wait(kind) over a machine's states and steps (packages/machine/src/run.ts: wait, settle,
\* stop, reach_of). `pnpm formal` runs it over the generated module of stage, whose states lie one,
\* two and three steps apart.
\* A wait settles at once when the machine is in its state, or when the state can no longer come;
\* each move settles the waits it answers or puts out of reach; stop settles every wait and
\* refuses every move after. A move is go(to), from wherever it is, or move(from, to), only if it
\* is still in from (asked: the from of the last move(from, to), "go" for a go, "none" else).
EXTENDS Prelude, Planted

CONSTANTS States, Initial, Steps(_), Waiters

VARIABLES state, stopped, wait, asked

vars == <<state, stopped, wait, asked>>

P == INSTANCE StalePromise
Machine == INSTANCE MachinePromise

\* The states s reaches in one or more steps.
Reach(s) ==
    LET R[n \in 0..Cardinality(States)] ==
            IF n = 0 THEN Steps(s) ELSE R[n - 1] \cup UNION {Steps(x) : x \in R[n - 1]}
    IN R[Cardinality(States)]

\* What the code reads as the states still ahead of s.
Ahead(s) == IF Bug("reach_one_step") THEN Steps(s) ELSE Reach(s)

\* The states a step of the machine enters.
Targets == UNION {Steps(s) : s \in States}

None == [kind |-> "none", status |-> "idle", got |-> "none"]

Init ==
    /\ state = Initial
    /\ stopped = FALSE
    /\ wait = [w \in Waiters |-> None]
    /\ asked = "none"

Waits(w, k) ==
    /\ wait[w].status = "idle"
    /\ wait' = [wait EXCEPT ![w] =
           IF stopped THEN [kind |-> k, status |-> "stale", got |-> "none"]
           ELSE IF state = k THEN [kind |-> k, status |-> "value", got |-> state]
           ELSE IF k \notin Ahead(state) /\ ~Bug("no_check_at_wait")
                THEN [kind |-> k, status |-> "stale", got |-> "none"]
           ELSE [kind |-> k, status |-> "pending", got |-> "none"]]
    /\ UNCHANGED <<state, stopped, asked>>

Settled(x, t) ==
    IF x.status # "pending" THEN x
    ELSE IF x.kind = t \/ Bug("settle_any") THEN [x EXCEPT !.status = "value", !.got = t]
    ELSE IF x.kind \notin Ahead(t) /\ ~Bug("keep_unreachable") THEN [x EXCEPT !.status = "stale"]
    ELSE x

\* The machine enters t, and every wait hears it.
Enters(t) ==
    /\ state' = t
    /\ wait' = [w \in Waiters |-> Settled(wait[w], t)]
    /\ UNCHANGED stopped

\* go(t): along a step from wherever it is.
Moves(t) ==
    /\ ~stopped
    /\ t \in Steps(state)
    /\ Enters(t)
    /\ asked' = "go"

\* move(f, t): only if it is still in f; else it answers false and nothing moves.
MovesFrom(f, t) ==
    /\ t \in Steps(f)
    /\ asked' = f
    /\ IF /\ state = f \/ Bug("move_from_anywhere")
          /\ ~stopped \/ Bug("move_after_stop")
       THEN Enters(t)
       ELSE UNCHANGED <<state, stopped, wait>>

Stops ==
    /\ ~stopped
    /\ stopped' = TRUE
    /\ wait' = [w \in Waiters |->
           IF wait[w].status = "pending" /\ ~Bug("stop_keeps_waits")
           THEN [wait[w] EXCEPT !.status = "stale"] ELSE wait[w]]
    /\ UNCHANGED <<state, asked>>

App ==
    \/ \E w \in Waiters, k \in States : Waits(w, k)
    \/ \E t \in Targets : Moves(t)
    \/ \E f \in States : \E t \in Steps(f) : MovesFrom(f, t)
    \/ Stops

\* Nothing is ever owed: every step is the app's (a wait, a move, a stop), and a wait settles in
\* the step that answers it or puts it out of reach.
Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

NeverHangs == \A w \in Waiters :
    wait[w].status = "pending" => P!CanStillCome(stopped, wait[w].kind, Reach(state))

ValueIsItsState == \A w \in Waiters :
    wait[w].status = "value" => P!ValueIsItsState(wait[w].got, wait[w].kind)

StaleOnlyWhenOut == [][\A w \in Waiters :
    (wait[w].status # "stale" /\ wait'[w].status = "stale")
        => P!StaleOnlyWhenOut(stopped', wait'[w].kind, state', Reach(state'))]_vars

NoMoveAfterStop == [][Machine!NoMoveAfterStop(stopped, state, state')]_vars

MovesOnlyFromItsFrom ==
    [][asked' \notin {"go", "none"} => Machine!MovesOnlyWhenIn(state, asked', state')]_vars
====

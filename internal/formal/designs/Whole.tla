---- MODULE Whole ----
\* A wait on several parts at once (`scope.task(() => Promise.all([...]))`), in a scope that may
\* close first (packages/machine/src/scope.ts: task; stale.ts: whole). A part settles with a value
\* or STALE; the task settles once every part did, or at once when its scope closes.
EXTENDS Prelude, Planted

CONSTANTS Parts

VARIABLES part, open, result

vars == <<part, open, result>>

P == INSTANCE StalePromise

First == CHOOSE p \in Parts : TRUE

\* What the code reads as "a part is STALE".
StaleSeen ==
    IF Bug("first_only") THEN part[First] = "stale" ELSE \E p \in Parts : part[p] = "stale"

Init ==
    /\ part = [p \in Parts |-> "pending"]
    /\ open = TRUE
    /\ result = "pending"

PartSettles(p, v) ==
    /\ part[p] = "pending"
    /\ part' = [part EXCEPT ![p] = v]
    /\ UNCHANGED <<open, result>>

ScopeCloses ==
    /\ open
    /\ open' = FALSE
    /\ result' = IF result = "pending" /\ ~Bug("close_waits_for_work") /\ ~Bug("late_answer")
                 THEN "stale" ELSE result
    /\ UNCHANGED part

WorkLands ==
    /\ result = "pending"
    /\ \A p \in Parts : part[p] # "pending"
    /\ ~(Bug("stale_never_lands") /\ \E p \in Parts : part[p] = "stale")
    /\ result' = IF (~open /\ ~Bug("late_answer")) \/ StaleSeen THEN "stale" ELSE "value"
    /\ UNCHANGED <<part, open>>

\* Every part settled, the task settled and its scope closed: nothing is left to happen.
Rests ==
    /\ \A p \in Parts : part[p] # "pending"
    /\ result # "pending"
    /\ ~open
    /\ UNCHANGED vars

Next ==
    \/ \E p \in Parts, v \in {"value", "stale"} : PartSettles(p, v)
    \/ ScopeCloses
    \/ WorkLands
    \/ Rests

\* What the design owes: once every part settled, the whole lands (Promise.all settles).
Owed == WorkLands

Spec == Init /\ [][Next]_vars /\ WF_vars(Owed)

Fresh == result = "value" => P!NoStalePart(part)
NeverHangs == P!SettledOnceClosed(open, result)
NoLateAnswer == [][(result # "value" /\ result' = "value") => P!NoLateAnswer(open)]_vars
SettlesWithItsParts == (\A p \in Parts : part[p] # "pending") ~> P!Settled(result)
====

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
    /\ p \in Parts
    /\ part[p] = "pending"
    /\ part' = [part EXCEPT ![p] = v]
    /\ UNCHANGED <<open, result>>

ScopeCloses ==
    /\ open
    /\ open' = FALSE
    /\ result' = IF result = "pending" /\ ~Bug("close_waits_for_work") /\ ~Bug("late_answer")
                 THEN "stale" ELSE result
    /\ UNCHANGED part

WorkLands(o) ==
    /\ o = "task"
    /\ result = "pending"
    /\ \A p \in Parts : part[p] # "pending"
    /\ ~(Bug("stale_never_lands") /\ \E p \in Parts : part[p] = "stale")
    /\ result' = IF (~open /\ ~Bug("late_answer")) \/ StaleSeen THEN "stale" ELSE "value"
    /\ UNCHANGED <<part, open>>

App == ScopeCloses

\* What each part is owed: the work the task waits on settles, with a value or STALE. What the task
\* is owed: once every part settled, the whole lands (Promise.all settles).
Owers == {"task"} \cup Parts
Busy(o) == IF o = "task" THEN result = "pending" ELSE part[o] = "pending"
OwedBy(o) ==
    IF o = "task" THEN WorkLands(o)
    ELSE \E v \in {"value", "stale"} : PartSettles(o, v)

Fresh == result = "value" => P!NoStalePart(part)
NeverHangs == P!SettledOnceClosed(open, result)
NoLateAnswer == [][(result # "value" /\ result' = "value") => P!NoLateAnswer(open)]_vars
SettlesWithItsParts == P!PartsSettled(part, result) ~> P!Settled(part, result)
====

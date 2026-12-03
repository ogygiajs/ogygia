---- MODULE Queue ----
\* A plain queue: at most Max jobs hold a place, the rest wait in the order pushed
\* (packages/machine/src/queue.ts: push, release, cancel, the deadline timer, the owner's close).
\* A release hands its place to the next waiting job in the same step. A job whose deadline came,
\* or that was cancelled, leaves the line stale. A job may release its place twice (an app bug the
\* queue must survive).
EXTENDS Prelude, Planted

CONSTANTS Jobs, Max

VARIABLES st, line, holding, pushed, closed

vars == <<st, line, holding, pushed, closed>>

P == INSTANCE QueuePromise

Started == {j \in Jobs : st[j] = "started"}
EverStarted == {j \in Jobs : st[j] \in {"started", "released"}}
Waiting == {j \in Jobs : st[j] = "waiting"}

Init ==
    /\ st = [j \in Jobs |-> "new"]
    /\ line = <<>>
    /\ holding = 0
    /\ pushed = <<>>
    /\ closed = FALSE

\* The line once j left it.
Without(l, j) == SelectSeq(l, LAMBDA x : x # j)

\* A place is free: the next job in line takes it, in this step.
HandOn(stv, l, h) ==
    IF l = <<>> THEN [st |-> stv, line |-> l, holding |-> IF Bug("release_keeps_place") THEN h ELSE h - 1]
    ELSE LET next == IF Bug("lifo") THEN l[Len(l)] ELSE Head(l) IN
         [st |-> [stv EXCEPT ![next] = "started"], line |-> Without(l, next), holding |-> h]

Pushes(j) ==
    /\ st[j] = "new"
    /\ pushed' = Append(pushed, j)
    /\ CASE closed ->
              st' = [st EXCEPT ![j] = "stale"] /\ UNCHANGED <<line, holding>>
         [] holding < Max /\ line = <<>> ->
              st' = [st EXCEPT ![j] = "started"] /\ holding' = holding + 1 /\ UNCHANGED line
         [] OTHER ->
              /\ st' = [st EXCEPT ![j] = "waiting"]
              /\ line' = IF Bug("push_off_line") THEN line ELSE Append(line, j)
              /\ UNCHANGED holding
    /\ UNCHANGED closed

Releases(j) ==
    /\ st[j] = "started"
    /\ LET h == IF Bug("release_no_handoff") THEN [st |-> st, line |-> line, holding |-> holding - 1]
                ELSE HandOn(st, line, holding)
       IN /\ st' = [h.st EXCEPT ![j] = "released"]
          /\ line' = h.line
          /\ holding' = h.holding
    /\ UNCHANGED <<pushed, closed>>

ReleasesAgain(j) ==
    /\ st[j] = "released"
    /\ Bug("release_twice")
    /\ LET h == HandOn(st, line, holding) IN
       /\ st' = h.st /\ line' = h.line /\ holding' = h.holding
    /\ UNCHANGED <<pushed, closed>>

DeadlineComes(j) ==
    /\ st[j] = "waiting"
    /\ st' = [st EXCEPT ![j] = "stale"]
    /\ line' = Without(line, j)
    /\ UNCHANGED <<holding, pushed, closed>>

Cancelled(j) ==
    /\ st[j] = "waiting"
    /\ st' = [st EXCEPT ![j] = "stale"]
    /\ line' = IF Bug("cancel_keeps_place_in_line") THEN line ELSE Without(line, j)
    /\ UNCHANGED <<holding, pushed, closed>>

OwnerCloses ==
    /\ ~closed
    /\ closed' = TRUE
    /\ st' = [j \in Jobs |-> IF st[j] = "waiting" THEN "stale" ELSE st[j]]
    /\ line' = IF Bug("close_keeps_line") THEN line ELSE <<>>
    /\ UNCHANGED <<holding, pushed>>

\* No place is held and no job waits: nothing is left to run until the app pushes again.
Rests ==
    /\ holding = 0
    /\ Waiting = {}
    /\ line = <<>>
    /\ UNCHANGED vars

\* What the design owes: a started job's work ends and it releases its place (start(job, place):
\* "place is its until place.release()"; work that never ends holds its place for ever, in any
\* queue).
Owed == \E j \in Jobs : Releases(j)

Next ==
    \/ \E j \in Jobs : Pushes(j)
    \/ Owed
    \/ \E j \in Jobs : ReleasesAgain(j)
    \/ \E j \in Jobs : DeadlineComes(j)
    \/ \E j \in Jobs : Cancelled(j)
    \/ OwnerCloses
    \/ Rests

Spec == Init /\ [][Next]_vars /\ \A j \in Jobs : WF_vars(Releases(j))

AtMostMax == P!AtMostMax(Started, Max)
FirstComeFirstServed == P!FirstComeFirstServed(Waiting, EverStarted, pushed)
NoFreePlaceWhileWaiting == P!NoFreePlaceWhileWaiting(line, Started, Max)
StaleNeverStarts == [][\A j \in Jobs : P!StaysStale(st[j], st'[j])]_vars
NothingWaitsOnceClosed == P!NothingWaitsOnceClosed(closed, line)
WaiterServed == \A j \in Jobs : (st[j] = "waiting") ~> P!Served(st[j])
====

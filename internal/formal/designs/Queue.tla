---- MODULE Queue ----
\* A plain queue: at most Max jobs hold a place, the rest wait in the order pushed
\* (packages/machine/src/queue.ts: push, release, cancel, the deadline timer, the owner's close).
\* A release hands its place to the next waiting job in the same step, passing over the jobs ahead
\* of it whose deadline came. A job pushed with a deadline (timed) has its deadline come in time
\* (due), and the queue's one timer then makes it stale. A job that was cancelled leaves the line
\* stale. A job may release its place twice (an app bug the queue must survive).
EXTENDS Prelude, Planted

CONSTANTS Jobs, Max

VARIABLES st, line, holding, pushed, closed, timed, due

vars == <<st, line, holding, pushed, closed, timed, due>>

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
    /\ timed = [j \in Jobs |-> FALSE]
    /\ due = [j \in Jobs |-> FALSE]

\* The line once j left it.
Without(l, j) == SelectSeq(l, LAMBDA x : x # j)

\* The jobs at the head of l whose deadline came: a release passes over them.
DueAhead(l) ==
    LET n == CHOOSE n \in 0..Len(l) :
                 /\ \A i \in 1..n : due[l[i]]
                 /\ n = Len(l) \/ ~due[l[n + 1]]
    IN IF Bug("release_starts_due") THEN <<>> ELSE SubSeq(l, 1, n)

\* A place is free: the jobs ahead whose deadline came go stale, and the next job in line takes the
\* place, in this step.
HandOn(stv, l, h) ==
    LET over == Range(DueAhead(l))
        rest == SelectSeq(l, LAMBDA x : x \notin over)
        left == [j \in Jobs |-> IF j \in over THEN "stale" ELSE stv[j]]
    IN IF rest = <<>>
       THEN [st |-> left, line |-> rest, holding |-> IF Bug("release_keeps_place") THEN h ELSE h - 1]
       ELSE LET next == IF Bug("lifo") THEN rest[Len(rest)] ELSE Head(rest) IN
            [st |-> [left EXCEPT ![next] = "started"], line |-> Without(rest, next), holding |-> h]

Pushes(j) ==
    /\ st[j] = "new"
    /\ pushed' = Append(pushed, j)
    /\ \E t \in BOOLEAN : timed' = [timed EXCEPT ![j] = t]
    /\ CASE closed ->
              st' = [st EXCEPT ![j] = "stale"] /\ UNCHANGED <<line, holding>>
         [] holding < Max /\ line = <<>> ->
              st' = [st EXCEPT ![j] = "started"] /\ holding' = holding + 1 /\ UNCHANGED line
         [] OTHER ->
              /\ st' = [st EXCEPT ![j] = "waiting"]
              /\ line' = IF Bug("push_off_line") THEN line ELSE Append(line, j)
              /\ UNCHANGED holding
    /\ UNCHANGED <<closed, due>>

Releases(j) ==
    /\ st[j] = "started"
    /\ ~(Bug("release_refused_while_waited") /\ line # <<>>)
    /\ LET h == IF Bug("release_no_handoff") THEN [st |-> st, line |-> line, holding |-> holding - 1]
                ELSE HandOn(st, line, holding)
       IN /\ st' = [h.st EXCEPT ![j] = "released"]
          /\ line' = h.line
          /\ holding' = h.holding
    /\ UNCHANGED <<pushed, closed, timed, due>>

\* A second release of a place: it does nothing.
ReleasesAgain(j) ==
    /\ st[j] = "released"
    /\ LET h == IF Bug("release_twice") THEN HandOn(st, line, holding)
                ELSE [st |-> st, line |-> line, holding |-> holding]
       IN /\ st' = h.st /\ line' = h.line /\ holding' = h.holding
    /\ UNCHANGED <<pushed, closed, timed, due>>

\* The deadline of waiting job j comes: time goes on, and the timer the queue armed is due.
DeadlineComes(j) ==
    /\ st[j] = "waiting" /\ timed[j] /\ ~due[j]
    /\ ~Bug("timer_never_fires")
    /\ due' = [due EXCEPT ![j] = TRUE]
    /\ UNCHANGED <<st, line, holding, pushed, closed, timed>>

\* The timer runs: every waiting job whose deadline came goes stale and leaves the line.
TimerRuns(j) ==
    /\ st[j] = "waiting" /\ due[j]
    /\ st' = [k \in Jobs |-> IF st[k] = "waiting" /\ due[k] THEN "stale" ELSE st[k]]
    /\ line' = SelectSeq(line, LAMBDA x : ~due[x])
    /\ UNCHANGED <<holding, pushed, closed, timed, due>>

Cancelled(j) ==
    /\ st[j] = "waiting"
    /\ st' = [st EXCEPT ![j] = "stale"]
    /\ line' = IF Bug("cancel_keeps_place_in_line") THEN line ELSE Without(line, j)
    /\ UNCHANGED <<holding, pushed, closed, timed, due>>

OwnerCloses ==
    /\ ~closed
    /\ closed' = TRUE
    /\ st' = [j \in Jobs |-> IF st[j] = "waiting" THEN "stale" ELSE st[j]]
    /\ line' = IF Bug("close_keeps_line") THEN line ELSE <<>>
    /\ UNCHANGED <<holding, pushed, timed, due>>

App ==
    \/ \E j \in Jobs : Pushes(j)
    \/ \E j \in Jobs : ReleasesAgain(j)
    \/ \E j \in Jobs : Cancelled(j)
    \/ OwnerCloses

\* What each job is owed: pushed, it is started in its turn, and once started its work ends and it
\* releases its place (start(job, place): "place is its until place.release()"; work that never
\* ends holds its place for ever, in any queue); while it waits with a deadline, its deadline comes
\* and the timer the queue armed for it runs (what the queue started ends).
Owers == Jobs \X {"work", "deadline"}
Busy(o) ==
    IF o[2] = "work" THEN st[o[1]] \in {"waiting", "started"}
    ELSE st[o[1]] = "waiting" /\ timed[o[1]]
OwedBy(o) ==
    IF o[2] = "work" THEN Releases(o[1])
    ELSE DeadlineComes(o[1]) \/ TimerRuns(o[1])

\* The timers alone: a waiting job with a deadline is served or goes stale by them, even when no
\* holder ever releases.
Timers == Jobs \X {"deadline"}

AtMostMax == P!AtMostMax(Started, Max)
FirstComeFirstServed == P!FirstComeFirstServed(Waiting, EverStarted, pushed)
NoFreePlaceWhileWaiting == P!NoFreePlaceWhileWaiting(line, Started, Max)
StaleNeverStarts == [][\A j \in Jobs : P!StaysStale(st[j], st'[j])]_vars
PassedOverOnceDue == [][\A j \in Jobs : P!NeverStartsPastDeadline(due[j], st[j], st'[j])]_vars
NothingWaitsOnceClosed == P!NothingWaitsOnceClosed(closed, line)
WaiterServed == \A j \in Jobs : P!Waits(st[j]) ~> P!Served(st[j])
TimedWaiterServed == \A j \in Jobs : P!WaitsWithDeadline(st[j], timed[j]) ~> P!ServedByDeadline(st[j], timed[j])
====

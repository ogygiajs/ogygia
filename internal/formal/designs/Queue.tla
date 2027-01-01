---- MODULE Queue ----
\* A plain queue: at most Max jobs hold a place, the rest wait in the order pushed
\* (packages/machine/src/queue.ts: push, release, cancel, the deadline timer, the owner's close).
\* A release hands its place to the next waiting job in the same step, passing over the jobs ahead
\* of it whose deadline came. A job pushed with a deadline (timed) has its deadline come in time
\* (due), and the queue's one timer then makes it stale. A job that was cancelled leaves the line
\* stale. A job may release its place twice (an app bug the queue must survive). A job's start may
\* throw (said at its push, `throws`): it is reported, its place goes back, and the next job in line
\* starts in the same step. A cancel of a started job leaves it alone. `last` names the step a
\* cancel took, and a second release (a step that, done right, changes nothing else).
EXTENDS Prelude, Planted

CONSTANTS Jobs, Max

VARIABLES st, line, holding, pushed, closed, timed, due, throws, said, last

vars == <<st, line, holding, pushed, closed, timed, due, throws, said, last>>

P == INSTANCE QueuePromise

Started == {j \in Jobs : st[j] = "started"}
EverStarted == {j \in Jobs : st[j] \in {"started", "released", "threw"}}
Waiting == {j \in Jobs : st[j] = "waiting"}

Init ==
    /\ st = [j \in Jobs |-> "new"]
    /\ line = <<>>
    /\ holding = 0
    /\ pushed = <<>>
    /\ closed = FALSE
    /\ timed = [j \in Jobs |-> FALSE]
    /\ due = [j \in Jobs |-> FALSE]
    /\ throws = [j \in Jobs |-> FALSE]
    /\ said = [j \in Jobs |-> 0]
    /\ last = <<>>

\* The line once j left it.
Without(l, j) == SelectSeq(l, LAMBDA x : x # j)

Min(S) == CHOOSE x \in S : \A y \in S : x <= y
Reverse(s) == [i \in 1..Len(s) |-> s[Len(s) + 1 - i]]

\* A job whose deadline came: a release passes over it.
Due(j) == due[j] /\ ~Bug("release_starts_due")
\* A job a release does not leave holding the place: its deadline came, or its start throws.
Skip(j) == Due(j) \/ throws[j]

\* A start that throws is reported.
Heard(sv, j) == IF Bug("throw_quiet") THEN sv ELSE [sv EXCEPT ![j] = @ + 1]

\* A place is free: the jobs at the head of the line whose deadline came go stale, those whose start
\* throws are reported and give the place back, and the next job in line takes the place, in this
\* step.
HandOn(stv, sv, l, h) ==
    LET ord == IF Bug("lifo") THEN Reverse(l) ELSE l
        n == CHOOSE n \in 0..Len(ord) :
                 /\ \A i \in 1..n : Skip(ord[i])
                 /\ n = Len(ord) \/ ~Skip(ord[n + 1])
        threw == {i \in 1..n : ~Due(ord[i])}
        stops == (Bug("throw_stops_line") \/ Bug("throw_keeps_place")) /\ threw # {}
        cut == IF stops THEN Min(threw) ELSE n
        over == Range(SubSeq(ord, 1, cut))
        left == [j \in Jobs |-> IF j \in over THEN IF Due(j) THEN "stale" ELSE "threw" ELSE stv[j]]
        heard == [j \in Jobs |-> IF j \in over /\ ~Due(j) /\ ~Bug("throw_quiet") THEN sv[j] + 1 ELSE sv[j]]
        rest == SelectSeq(l, LAMBDA x : x \notin over)
    IN CASE stops ->
              [st |-> left, said |-> heard, line |-> rest,
               holding |-> IF Bug("throw_keeps_place") THEN h ELSE h - 1]
         [] cut = Len(ord) ->
              [st |-> left, said |-> heard, line |-> rest,
               holding |-> IF Bug("release_keeps_place") THEN h ELSE h - 1]
         [] OTHER ->
              [st |-> [left EXCEPT ![ord[cut + 1]] = "started"], said |-> heard,
               line |-> Without(rest, ord[cut + 1]), holding |-> h]

Pushes(j) ==
    /\ st[j] = "new"
    /\ pushed' = Append(pushed, j)
    /\ \E t \in BOOLEAN : timed' = [timed EXCEPT ![j] = t]
    /\ \E t \in BOOLEAN : throws' = [throws EXCEPT ![j] = t]
    /\ CASE closed ->
              st' = [st EXCEPT ![j] = "stale"] /\ UNCHANGED <<line, holding, said>>
         [] holding < Max /\ line = <<>> /\ throws'[j] ->
              /\ st' = [st EXCEPT ![j] = "threw"]
              /\ said' = Heard(said, j)
              /\ holding' = IF Bug("throw_keeps_place") THEN holding + 1 ELSE holding
              /\ UNCHANGED line
         [] holding < Max /\ line = <<>> ->
              st' = [st EXCEPT ![j] = "started"] /\ holding' = holding + 1 /\ UNCHANGED <<line, said>>
         [] OTHER ->
              /\ st' = [st EXCEPT ![j] = "waiting"]
              /\ line' = IF Bug("push_off_line") THEN line ELSE Append(line, j)
              /\ UNCHANGED <<holding, said>>
    /\ last' = <<>>
    /\ UNCHANGED <<closed, due>>

Releases(j) ==
    /\ st[j] = "started"
    /\ ~(Bug("release_refused_while_waited") /\ line # <<>>)
    /\ LET h == IF Bug("release_no_handoff")
                THEN [st |-> st, said |-> said, line |-> line, holding |-> holding - 1]
                ELSE HandOn(st, said, line, holding)
       IN /\ st' = [h.st EXCEPT ![j] = "released"]
          /\ said' = h.said
          /\ line' = h.line
          /\ holding' = h.holding
    /\ last' = <<>>
    /\ UNCHANGED <<pushed, closed, timed, due, throws>>

\* A second release of a place: it does nothing.
ReleasesAgain(j) ==
    /\ st[j] = "released"
    /\ LET h == IF Bug("release_twice") /\ line # <<>> THEN HandOn(st, said, line, holding)
                ELSE [st |-> st, said |-> said, line |-> line, holding |-> holding]
       IN /\ st' = h.st /\ said' = h.said /\ line' = h.line /\ holding' = h.holding
    /\ last' = <<"again", j>>
    /\ UNCHANGED <<pushed, closed, timed, due, throws>>

\* The deadline of waiting job j comes: time goes on, and the timer the queue armed is due.
DeadlineComes(j) ==
    /\ st[j] = "waiting" /\ timed[j] /\ ~due[j]
    /\ ~Bug("timer_never_fires")
    /\ due' = [due EXCEPT ![j] = TRUE]
    /\ last' = <<>>
    /\ UNCHANGED <<st, line, holding, pushed, closed, timed, throws, said>>

\* The timer runs: every waiting job whose deadline came goes stale and leaves the line.
TimerRuns(j) ==
    /\ st[j] = "waiting" /\ due[j]
    /\ st' = [k \in Jobs |-> IF st[k] = "waiting" /\ due[k] THEN "stale" ELSE st[k]]
    /\ line' = SelectSeq(line, LAMBDA x : ~due[x])
    /\ last' = <<>>
    /\ UNCHANGED <<holding, pushed, closed, timed, due, throws, said>>

Cancelled(j) ==
    /\ st[j] = "waiting"
    /\ st' = [st EXCEPT ![j] = "stale"]
    /\ line' = IF Bug("cancel_keeps_place_in_line") THEN line ELSE Without(line, j)
    /\ last' = <<"cancel", j>>
    /\ UNCHANGED <<holding, pushed, closed, timed, due, throws, said>>

\* A cancel of a started job: it does nothing.
CancelledStarted(j) ==
    /\ st[j] = "started"
    /\ LET h == IF Bug("cancel_started") THEN HandOn(st, said, line, holding)
                ELSE [st |-> st, said |-> said, line |-> line, holding |-> holding]
       IN /\ st' = IF Bug("cancel_started") THEN [h.st EXCEPT ![j] = "stale"] ELSE h.st
          /\ said' = h.said /\ line' = h.line /\ holding' = h.holding
    /\ last' = <<"cancel", j>>
    /\ UNCHANGED <<pushed, closed, timed, due, throws>>

OwnerCloses ==
    /\ ~closed
    /\ closed' = TRUE
    /\ st' = [j \in Jobs |-> IF st[j] = "waiting" THEN "stale" ELSE st[j]]
    /\ line' = IF Bug("close_keeps_line") THEN line ELSE <<>>
    /\ last' = <<>>
    /\ UNCHANGED <<holding, pushed, timed, due, throws, said>>

App ==
    \/ \E j \in Jobs : Pushes(j)
    \/ \E j \in Jobs : ReleasesAgain(j)
    \/ \E j \in Jobs : Cancelled(j)
    \/ \E j \in Jobs : CancelledStarted(j)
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
PassedOverOnceDue ==
    [][\A j \in Jobs :
         P!NeverStartsPastDeadline(due[j] /\ st[j] = "waiting", st'[j] \in {"started", "threw"})]_vars
ThrowReported == \A j \in Jobs : P!ThrowReportedOnce(st[j] = "threw", said[j])
StartedUntouched == [][\A j \in Jobs : P!LeavesOnlyByRelease(st[j] = "started", st'[j] \in {"started", "released"})]_vars
NothingWaitsOnceClosed == P!NothingWaitsOnceClosed(closed, line)
WaiterServed == \A j \in Jobs : P!Waits(st[j]) ~> P!Served(st[j])
TimedWaiterServed == \A j \in Jobs : P!WaitsWithDeadline(st[j], timed[j]) ~> P!ServedByDeadline(st[j], timed[j])
====

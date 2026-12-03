---- MODULE Mailbox ----
\* A mailbox and its handlers (packages/machine/src/mailbox.ts: post, turn.wait, the turn's end,
\* the owner's close). A handler posted to an idle box runs at once; one posted while a turn is held
\* (from outside, or by the handler holding it) queues. A handler's turn lasts until it waits or
\* ends; when its wait settles it queues for a turn again. Each handler step is a call into app
\* code.
EXTENDS Prelude, Planted

CONSTANTS Handlers

VARIABLES pc, holder, queue, closed, posted, started

vars == <<pc, holder, queue, closed, posted, started>>

P == INSTANCE MailboxPromise

Init ==
    /\ pc = [h \in Handlers |-> "new"]
    /\ holder = 0
    /\ queue = <<>>
    /\ closed = FALSE
    /\ posted = <<>>
    /\ started = <<>>

\* The turn is free: the next job in the queue takes it, in this step.
TurnFreed(pcv) ==
    IF queue = <<>> \/ Bug("end_no_drain") \/ Bug("end_keeps_turn")
    THEN /\ holder' = IF queue # <<>> /\ Bug("end_keeps_turn") THEN holder ELSE 0
         /\ pc' = pcv
         /\ UNCHANGED <<queue, started>>
    ELSE LET job == IF Bug("lifo") THEN queue[Len(queue)] ELSE Head(queue) IN
         /\ holder' = job.h
         /\ pc' = [pcv EXCEPT ![job.h] = "running"]
         /\ queue' = SelectSeq(queue, LAMBDA x : x # job)
         /\ started' = IF job.kind = "start" THEN Append(started, job.h) ELSE started

\* Handler g is posted: dropped once closed, run at once on an idle box, else queued.
Post(g, nested) ==
    /\ pc[g] = "new"
    /\ posted' = Append(posted, g)
    /\ CASE closed ->
              pc' = [pc EXCEPT ![g] = "dropped"] /\ UNCHANGED <<holder, queue, started>>
         [] holder = 0 \/ (nested /\ Bug("post_runs_nested")) ->
              /\ pc' = [pc EXCEPT ![g] = "running"]
              /\ holder' = g
              /\ started' = Append(started, g)
              /\ UNCHANGED queue
         [] OTHER ->
              /\ pc' = [pc EXCEPT ![g] = "queued"]
              /\ queue' = Append(queue, [kind |-> "start", h |-> g])
              /\ UNCHANGED <<holder, started>>
    /\ UNCHANGED closed

AppPosts(g) == Post(g, FALSE)

HandlerPosts(h, g) ==
    /\ holder = h /\ pc[h] = "running"
    /\ Post(g, TRUE)

HandlerWaits(h) ==
    /\ holder = h /\ pc[h] = "running"
    /\ TurnFreed([pc EXCEPT ![h] = IF closed THEN "stale" ELSE "waiting"])
    /\ UNCHANGED <<closed, posted>>

HandlerEnds(h) ==
    /\ holder = h /\ pc[h] = "running"
    /\ TurnFreed([pc EXCEPT ![h] = "done"])
    /\ UNCHANGED <<closed, posted>>

\* What handler h waited on settles: its turn again at once on an idle box, else it queues.
WorkSettles(h) ==
    /\ pc[h] = "waiting"
    /\ IF holder = 0
       THEN /\ pc' = [pc EXCEPT ![h] = "running"]
            /\ holder' = h
            /\ UNCHANGED queue
       ELSE /\ pc' = [pc EXCEPT ![h] = "ready"]
            /\ queue' = IF Bug("resume_cuts_line") THEN <<[kind |-> "resume", h |-> h]>> \o queue
                        ELSE Append(queue, [kind |-> "resume", h |-> h])
            /\ UNCHANGED holder
    /\ UNCHANGED <<closed, posted, started>>

\* The owner closes: the queue is dropped, every wait gives STALE; a handler running goes on.
OwnerCloses ==
    /\ ~closed
    /\ closed' = TRUE
    /\ queue' = IF Bug("close_keeps_queue") THEN queue ELSE <<>>
    /\ pc' = [h \in Handlers |->
           CASE pc[h] = "queued" -> "dropped"
             [] pc[h] \in {"waiting", "ready"} /\ ~Bug("close_keeps_waits") -> "stale"
             [] OTHER -> pc[h]]
    /\ UNCHANGED <<holder, posted, started>>

\* Nothing holds the turn, nothing is queued, and no handler is running or waiting: nothing is left
\* to run until the app posts again.
Rests ==
    /\ holder = 0
    /\ queue = <<>>
    /\ \A h \in Handlers : pc[h] \notin {"running", "waiting", "ready", "queued"}
    /\ UNCHANGED vars

\* What the design owes: a running handler returns (it waits or ends), and what a handler waits on
\* settles.
Owed ==
    \/ \E h \in Handlers : HandlerWaits(h)
    \/ \E h \in Handlers : HandlerEnds(h)
    \/ \E h \in Handlers : WorkSettles(h)

Next ==
    \/ \E g \in Handlers : AppPosts(g)
    \/ \E h, g \in Handlers : HandlerPosts(h, g)
    \/ Owed
    \/ OwnerCloses
    \/ Rests

Spec ==
    /\ Init /\ [][Next]_vars
    /\ \A h \in Handlers : WF_vars(HandlerWaits(h) \/ HandlerEnds(h))
    /\ \A h \in Handlers : WF_vars(WorkSettles(h))

OneTurn == P!OneTurn({h \in Handlers : pc[h] = "running"})
InOrderPosted == P!InOrderPosted(started, posted)
NothingStuck == P!NothingStuck(holder = 0, queue)
SettledOnceClosed == P!SettledOnceClosed(closed, {h \in Handlers : pc[h] \in {"waiting", "ready", "queued"}})
DroppedNeverRuns == [][\A h \in Handlers : P!DroppedNeverRuns(pc[h] = "dropped", pc'[h] = "dropped")]_vars
QueuedGetsATurn == \A h \in Handlers :
    (pc[h] \in {"queued", "ready"}) ~> P!GetsATurn(pc[h] = "running", pc[h] \in {"dropped", "stale"})
====

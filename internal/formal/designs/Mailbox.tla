---- MODULE Mailbox ----
\* A mailbox and its handlers (packages/machine/src/mailbox.ts: post, turn.wait, the turn's end,
\* the owner's close). A handler posted to an idle box runs at once; one posted while a turn is held
\* (from outside, or by the handler holding it) queues. A handler's turn lasts until it waits or
\* ends. What it waits on settles (the app's work ends), and then, in a step of its own, the box
\* gives it its turn back or queues it for one. Each handler step is a call into app code. A handler
\* waits at most MaxWaits times: its code ends (what started ends), as a handler's must in any box.
EXTENDS Prelude, Planted

CONSTANTS Handlers, MaxWaits

VARIABLES pc, holder, queue, closed, posted, started, waited

vars == <<pc, holder, queue, closed, posted, started, waited>>

P == INSTANCE MailboxPromise

Init ==
    /\ waited = [h \in Handlers |-> 0]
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
    /\ UNCHANGED <<closed, waited>>

AppPosts(g) == Post(g, FALSE)

HandlerPosts(h, g) ==
    /\ holder = h /\ pc[h] = "running"
    /\ Post(g, TRUE)

HandlerWaits(h) ==
    /\ holder = h /\ pc[h] = "running" /\ waited[h] < MaxWaits
    /\ TurnFreed([pc EXCEPT ![h] = IF closed THEN "stale" ELSE "waiting"])
    /\ waited' = [waited EXCEPT ![h] = @ + 1]
    /\ UNCHANGED <<closed, posted>>

HandlerEnds(h) ==
    /\ holder = h /\ pc[h] = "running"
    /\ TurnFreed([pc EXCEPT ![h] = "done"])
    /\ UNCHANGED <<closed, posted, waited>>

\* What handler h waits on settles: the app's work ends.
WorkSettled(h) ==
    /\ pc[h] = "waiting"
    /\ pc' = [pc EXCEPT ![h] = "settled"]
    /\ UNCHANGED <<holder, queue, closed, posted, started, waited>>

\* The box takes handler h back: its turn again at once on an idle box, else it queues.
TakenBack(h) ==
    /\ pc[h] = "settled"
    /\ IF holder = 0
       THEN /\ pc' = [pc EXCEPT ![h] = "running"]
            /\ holder' = h
            /\ UNCHANGED queue
       ELSE /\ pc' = [pc EXCEPT ![h] = IF Bug("busy_take_back_lost") THEN "lost" ELSE "ready"]
            /\ queue' = CASE Bug("busy_take_back_lost") -> queue
                          [] Bug("resume_cuts_line") -> <<[kind |-> "resume", h |-> h]>> \o queue
                          [] OTHER -> Append(queue, [kind |-> "resume", h |-> h])
            /\ UNCHANGED holder
    /\ UNCHANGED <<closed, posted, started, waited>>

\* The owner closes: the queue is dropped, every wait gives STALE; a handler running goes on.
OwnerCloses ==
    /\ ~closed
    /\ closed' = TRUE
    /\ queue' = IF Bug("close_keeps_queue") THEN queue ELSE <<>>
    /\ pc' = [h \in Handlers |->
           CASE pc[h] = "queued" -> "dropped"
             [] pc[h] \in {"waiting", "settled", "ready", "lost"} /\ ~Bug("close_keeps_waits") -> "stale"
             [] OTHER -> pc[h]]
    /\ UNCHANGED <<holder, posted, started, waited>>

\* Nothing holds the turn, nothing is queued, and no handler is running, waiting or due its turn
\* back: nothing is owed until the app posts again.
Rests ==
    /\ holder = 0
    /\ queue = <<>>
    /\ \A h \in Handlers : pc[h] \notin {"running", "waiting", "settled", "ready", "queued"}
    /\ UNCHANGED vars

App ==
    \/ \E g \in Handlers : AppPosts(g)
    \/ \E h, g \in Handlers : HandlerPosts(h, g)
    \/ OwnerCloses

\* What each handler is owed: its turn returns (it waits or ends), what it waits on settles, and
\* the box takes it back.
Owers == Handlers
OwedBy(h) == HandlerWaits(h) \/ HandlerEnds(h) \/ WorkSettled(h) \/ TakenBack(h)

OneTurn == P!OneTurn({h \in Handlers : pc[h] = "running"})
InOrderPosted == P!InOrderPosted(started, posted)
NothingStuck == P!NothingStuck(holder = 0, queue)
SettledOnceClosed == P!SettledOnceClosed(closed, {h \in Handlers : pc[h] \in {"waiting", "settled", "ready", "queued"}})
DroppedNeverRuns == [][\A h \in Handlers : P!DroppedNeverRuns(pc[h] = "dropped", pc'[h] = "dropped")]_vars
JoinsAtTheBack == [][P!AfterWhatIsAhead(queue, queue')]_vars
GetsItsTurn == \A h \in Handlers :
    (pc[h] \in {"queued", "waiting", "settled", "ready"})
        ~> P!GetsATurn(pc[h] = "running", pc[h] \in {"dropped", "stale"})
====

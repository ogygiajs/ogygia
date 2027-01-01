---- MODULE Mailbox ----
\* A mailbox and its handlers (packages/machine/src/mailbox.ts: post, turn.wait, the turn's end,
\* the owner's close). A handler posted to an idle box runs at once; one posted while a turn is held
\* (from outside, or by the handler holding it) queues. A handler's turn lasts until it waits or
\* ends. What it waits on settles (the app's work ends), and then, in a step of its own, the box
\* gives it its turn back or queues it for one. Each handler step is a call into app code. A handler
\* waits at most MaxWaits times: its code ends (what started ends), as a handler's must in any box.
\* A handler is posted in one of three forms (`form`, said at its post): one that runs, one whose code
\* throws as it starts (thrown to the poster when it runs at once, else reported: `said`), or one
\* asked (`ask`), whose `answer` is its value once it ends, or STALE once it is dropped or its wait
\* is. A handler that ended may wait again (a timer it left behind: `late`): outside any turn.
EXTENDS Prelude, Planted

CONSTANTS Handlers, MaxWaits

VARIABLES pc, holder, queue, closed, posted, started, waited, form, said, answer, late

vars == <<pc, holder, queue, closed, posted, started, waited, form, said, answer, late>>

P == INSTANCE MailboxPromise

Init ==
    /\ waited = [h \in Handlers |-> 0]
    /\ pc = [h \in Handlers |-> "new"]
    /\ holder = 0
    /\ queue = <<>>
    /\ closed = FALSE
    /\ posted = <<>>
    /\ started = <<>>
    /\ form = [h \in Handlers |-> "post"]
    /\ said = [h \in Handlers |-> "none"]
    /\ answer = [h \in Handlers |-> "none"]
    /\ late = <<>>

Reverse(q) == [i \in 1..Len(q) |-> q[Len(q) + 1 - i]]

\* A queued handler whose code throws as it starts.
Throws(job) == job.kind = "start" /\ form[job.h] = "throws"

\* The turn is free: the queued handlers at the front whose code throws run and are reported, and
\* the next job in the queue takes the turn, in this step.
TurnFreed(pcv) ==
    IF queue = <<>> \/ Bug("end_no_drain") \/ Bug("end_keeps_turn")
    THEN /\ holder' = IF queue # <<>> /\ Bug("end_keeps_turn") THEN holder ELSE 0
         /\ pc' = pcv
         /\ UNCHANGED <<queue, started, said>>
    ELSE LET ord == IF Bug("lifo") THEN Reverse(queue) ELSE queue
             n == CHOOSE n \in 0..Len(ord) :
                      /\ \A i \in 1..n : Throws(ord[i])
                      /\ n = Len(ord) \/ ~Throws(ord[n + 1])
             stops == Bug("throw_ends_drain") /\ n > 0
             cut == IF stops THEN 1 ELSE n
             over == SubSeq(ord, 1, cut)
             threw == {over[i].h : i \in 1..cut}
             left == [h \in Handlers |-> IF h \in threw THEN "threw" ELSE pcv[h]]
             rest == SelectSeq(queue, LAMBDA x : x \notin Range(over))
             ran == started \o [i \in 1..cut |-> over[i].h]
         IN /\ said' = [h \in Handlers |->
                          IF h \in threw /\ ~Bug("throw_quiet") THEN "reported" ELSE said[h]]
            /\ IF stops \/ cut = Len(ord)
               THEN /\ holder' = 0
                    /\ pc' = left
                    /\ queue' = rest
                    /\ started' = ran
               ELSE LET job == ord[cut + 1] IN
                    /\ holder' = job.h
                    /\ pc' = [left EXCEPT ![job.h] = "running"]
                    /\ queue' = SelectSeq(rest, LAMBDA x : x # job)
                    /\ started' = IF job.kind = "start" THEN Append(ran, job.h) ELSE ran

\* Handler g is posted: dropped once closed, run at once on an idle box, else queued.
Post(g, nested) ==
    /\ pc[g] = "new"
    /\ posted' = Append(posted, g)
    /\ \E f \in {"post", "throws", "ask"} : form' = [form EXCEPT ![g] = f]
    /\ CASE closed ->
              /\ pc' = [pc EXCEPT ![g] = "dropped"]
              /\ answer' = IF form'[g] = "ask" THEN [answer EXCEPT ![g] = "stale"] ELSE answer
              /\ UNCHANGED <<holder, queue, started, said>>
         [] (holder = 0 \/ (nested /\ Bug("post_runs_nested"))) /\ form'[g] = "throws" ->
              /\ pc' = [pc EXCEPT ![g] = "threw"]
              /\ said' = [said EXCEPT ![g] = "poster"]
              /\ started' = Append(started, g)
              /\ UNCHANGED <<holder, queue, answer>>
         [] holder = 0 \/ (nested /\ Bug("post_runs_nested")) ->
              /\ pc' = [pc EXCEPT ![g] = "running"]
              /\ holder' = g
              /\ started' = Append(started, g)
              /\ UNCHANGED <<queue, said, answer>>
         [] OTHER ->
              /\ pc' = [pc EXCEPT ![g] = "queued"]
              /\ queue' = Append(queue, [kind |-> "start", h |-> g])
              /\ UNCHANGED <<holder, started, said, answer>>
    /\ UNCHANGED <<closed, waited, late>>

AppPosts(g) == Post(g, FALSE)

HandlerPosts(h, g) ==
    /\ holder = h /\ pc[h] = "running"
    /\ Post(g, TRUE)

HandlerWaits(h) ==
    /\ holder = h /\ pc[h] = "running" /\ waited[h] < MaxWaits
    /\ TurnFreed([pc EXCEPT ![h] = IF closed THEN "stale" ELSE "waiting"])
    /\ waited' = [waited EXCEPT ![h] = @ + 1]
    /\ answer' = IF closed /\ form[h] = "ask" THEN [answer EXCEPT ![h] = "stale"] ELSE answer
    /\ UNCHANGED <<closed, posted, form, late>>

HandlerEnds(h) ==
    /\ holder = h /\ pc[h] = "running"
    /\ TurnFreed([pc EXCEPT ![h] = "done"])
    /\ answer' = IF form[h] = "ask" THEN [answer EXCEPT ![h] = "value"] ELSE answer
    /\ UNCHANGED <<closed, posted, waited, form, late>>

\* What handler h waits on settles: the app's work ends.
WorkSettled(h) ==
    /\ pc[h] = "waiting"
    /\ pc' = [pc EXCEPT ![h] = "settled"]
    /\ UNCHANGED <<holder, queue, closed, posted, started, waited, form, said, answer, late>>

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
    /\ UNCHANGED <<closed, posted, started, waited, form, said, answer, late>>

\* The owner closes: the queue is dropped, every wait gives STALE; a handler running goes on.
OwnerCloses ==
    /\ ~closed
    /\ closed' = TRUE
    /\ queue' = IF Bug("close_keeps_queue") THEN queue ELSE <<>>
    /\ pc' = [h \in Handlers |->
           CASE pc[h] = "queued" -> "dropped"
             [] pc[h] \in {"waiting", "settled", "ready", "lost"} /\ ~Bug("close_keeps_waits") -> "stale"
             [] OTHER -> pc[h]]
    /\ answer' = [h \in Handlers |->
           IF form[h] = "ask" /\ pc'[h] \in {"dropped", "stale"} /\ pc[h] # pc'[h]
              /\ ~(pc[h] = "queued" /\ Bug("ask_dropped_hangs"))
           THEN "stale" ELSE answer[h]]
    /\ late' = IF late # <<>> /\ late[2] = "waiting" /\ ~Bug("close_keeps_waits")
               THEN <<late[1], "stale">> ELSE late
    /\ UNCHANGED <<holder, posted, started, waited, form, said>>

\* Handler h, done, waits again (a timer it left behind): outside any turn.
LateWaits(h) ==
    /\ pc[h] = "done" /\ late = <<>>
    /\ late' = <<h, IF closed THEN "stale" ELSE "waiting">>
    /\ IF Bug("late_wait_ends_turn") /\ holder # 0
       THEN TurnFreed(pc)
       ELSE UNCHANGED <<holder, queue, pc, started, said>>
    /\ UNCHANGED <<closed, posted, waited, form, answer>>

\* What handler h's late wait waits on settles: its value, at once, with no turn.
LateSettles(h) ==
    /\ late = <<h, "waiting">>
    /\ late' = <<h, "value">>
    /\ UNCHANGED <<pc, holder, queue, closed, posted, started, waited, form, said, answer>>

App ==
    \/ \E g \in Handlers : AppPosts(g)
    \/ \E h \in Handlers : \E g \in Handlers \ {h} : HandlerPosts(h, g)
    \/ \E h \in Handlers : LateWaits(h)
    \/ OwnerCloses

\* What each handler is owed, from its post until it is done, dropped or STALE: its turn comes, its
\* turn returns (it waits or ends), what it waits on settles, and the box takes it back; once it
\* waits again after it ended, what that waits on settles.
Owers == Handlers
Busy(h) == pc[h] \notin {"new", "done", "dropped", "stale", "threw"} \/ late = <<h, "waiting">>
OwedBy(h) == HandlerWaits(h) \/ HandlerEnds(h) \/ WorkSettled(h) \/ TakenBack(h) \/ LateSettles(h)

OneTurn == P!OneTurn({h \in Handlers : pc[h] = "running"})
InOrderPosted == P!InOrderPosted(started, posted)
NothingStuck == P!NothingStuck(holder = 0, queue)
SettledOnceClosed ==
    P!SettledOnceClosed(closed, {h \in Handlers : pc[h] \in {"waiting", "settled", "ready", "queued"}
                                                \/ late = <<h, "waiting">>})
ThrowHeard == \A h \in Handlers : P!ThrowHeard(pc[h] = "threw", said[h])
AskAnswered == \A h \in Handlers :
    form[h] = "ask" => P!AskAnswered(pc[h] \in {"dropped", "stale"}, pc[h] = "done", answer[h])
LateTakesNoTurn == [][P!TakesNoTurn(late # late' /\ closed = closed', <<holder, queue>> = <<holder', queue'>>)]_vars
DroppedNeverRuns == [][\A h \in Handlers : P!DroppedNeverRuns(pc[h] = "dropped", pc'[h] = "dropped")]_vars
JoinsAtTheBack == [][P!AfterWhatIsAhead(queue, queue')]_vars
GetsItsTurn == \A h \in Handlers :
    P!AsksATurn(pc[h] \in {"queued", "waiting", "settled", "ready"}, pc[h] \in {"running", "threw"},
                pc[h] \in {"dropped", "stale"})
        ~> P!GetsATurn(pc[h] \in {"queued", "waiting", "settled", "ready"},
                       pc[h] \in {"running", "threw"}, pc[h] \in {"dropped", "stale"})
====

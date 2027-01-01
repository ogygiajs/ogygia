---- MODULE MailboxWaits ----
\* A mailbox's waits (packages/machine/src/mailbox.ts: turn.wait, `_wait`, `_ended`, `_back_in`, and
\* the drain in `_end_turn`), beside Mailbox, which checks the order of turns among three handlers
\* with one wait out each. Here a handler may have two waits out at once, and its code may end or
\* fail while one is out.
\*
\* A handler posted to an idle box runs at once; one posted while a turn is held (from outside, or
\* by the handler holding it) queues. A handler's turn lasts until it waits or ends. Each handler
\* step is a call into app code. A handler waits in its turn at most MaxWaits times: its code ends
\* (what started ends), as a handler's must in any box.
\*
\* Each wait is its own (`w[h][i]`): the turn wait (1), which ends the handler's turn, and one wait
\* from outside its turn (2), which ends nobody's: the second half of a `Promise.all` while the
\* handler is out, or a timer it left behind once it ended (`side`: one such wait in all). What a wait
\* waits on settles with a value or a rejection (the app's work ends), and then, in a step of its
\* own, the box hands it back. A handler whose code ended (`done`, `failed`) hears it at once, with no
\* turn. A handler holding the turn hears it at once, in its turn. Any other takes the turn on an
\* idle box, or queues for it; when its queued wait gets the turn, its other queued wait is heard in
\* that same turn. A rejection is heard as a value is, in the turn. A wait heard, or STALE, is free
\* again.
\*
\* A handler is posted in one of three forms (`form`, said at its post): one that runs, one whose code
\* throws as it starts (thrown to the poster when it runs at once, else reported: `said`), or one
\* asked (`ask`), whose `answer` is its value once it ends, its error once it fails, or STALE once it
\* is dropped or its wait is. A handler holding the turn may end or fail (reject): a posted one that
\* fails is an unhandled rejection (`said`). A handler that waits is `out`: its code waits on more
\* than the turn, and may end without hearing its wait (one it did not await). The box may belong to
\* an owner already closed: it starts closed.
EXTENDS Prelude, Planted

CONSTANTS Handlers, MaxWaits

VARIABLES pc, holder, queue, closed, posted, started, waited, w, form, said, answer, side

vars == <<pc, holder, queue, closed, posted, started, waited, w, form, said, answer, side>>

P == INSTANCE MailboxPromise

\* A handler's waits out at once: its turn wait (1), and one from outside its turn (2).
Waits == 1..2

Init ==
    /\ pc = [h \in Handlers |-> "new"]
    /\ holder = 0
    /\ queue = <<>>
    /\ closed \in BOOLEAN
    /\ posted = <<>>
    /\ started = <<>>
    /\ waited = [h \in Handlers |-> 0]
    /\ w = [h \in Handlers |-> [i \in Waits |-> "none"]]
    /\ form = [h \in Handlers |-> "post"]
    /\ said = [h \in Handlers |-> "none"]
    /\ answer = [h \in Handlers |-> "none"]
    /\ side = FALSE

\* A handler whose code ended: what its waits give it is heard at once, with no turn.
Ended == {"done", "failed"}

\* A wait not yet heard: out, settled (with a value or a rejection), or queued for the turn.
Unheard == {"waiting", "settled", "rejected", "ready"}

\* An ended handler, as the box sees it: one that ended while out is seen as live with a planted bug.
SeenEnded(h, pcv) == pcv[h] \in Ended /\ ~Bug("ended_wait_takes_turn")

\* A queued job that gives nobody the turn: a handler whose code throws as it starts (reported), or
\* a wait of a handler that ended (heard at once).
Passes(job, pcv) ==
    \/ job.kind = "start" /\ form[job.h] = "throws"
    \/ job.kind = "resume" /\ SeenEnded(job.h, pcv)

\* The turn is free (the handlers, waits and what is said as `pcv`, `wv` and `sv` leave them): the queued jobs at the
\* front that give nobody the turn pass, and the next job in the queue takes the turn, in this step.
\* A wait that takes it brings every other queued wait of its handler into that turn.
TurnFreed(pcv, wv, sv) ==
    IF queue = <<>>
    THEN /\ holder' = 0
         /\ pc' = pcv
         /\ w' = wv
         /\ said' = sv
         /\ UNCHANGED <<queue, started>>
    ELSE LET ord == queue
             n == CHOOSE n \in 0..Len(ord) :
                      /\ \A k \in 1..n : Passes(ord[k], pcv)
                      /\ n = Len(ord) \/ ~Passes(ord[n + 1], pcv)
             stops == Bug("pass_ends_drain") /\ n > 0 /\ ord[1].kind = "resume"
             cut == IF stops THEN 1 ELSE n
             over == SubSeq(ord, 1, cut)
             starts == SelectSeq(over, LAMBDA x : x.kind = "start")
             threw == Range([k \in DOMAIN starts |-> starts[k].h])
             heard == {<<x.h, x.i>> : x \in Range(SelectSeq(over, LAMBDA x : x.kind = "resume"))}
             left == [h \in Handlers |-> IF h \in threw THEN "threw" ELSE pcv[h]]
             wl == [h \in Handlers |-> [i \in Waits |-> IF <<h, i>> \in heard THEN "none" ELSE wv[h][i]]]
             rest == SelectSeq(queue, LAMBDA x : x \notin Range(over))
             ran == started \o [k \in DOMAIN starts |-> starts[k].h]
         IN /\ said' = [h \in Handlers |->
                          IF h \in threw THEN "reported" ELSE sv[h]]
            /\ IF stops \/ cut = Len(ord)
               THEN /\ holder' = 0
                    /\ pc' = left
                    /\ w' = wl
                    /\ queue' = rest
                    /\ started' = ran
               ELSE LET job == ord[cut + 1] IN
                    /\ holder' = job.h
                    /\ pc' = [left EXCEPT ![job.h] = IF @ \in Ended THEN @ ELSE "running"]
                    /\ IF job.kind = "start"
                       THEN /\ w' = wl
                            /\ queue' = SelectSeq(rest, LAMBDA x : x # job)
                            /\ started' = Append(ran, job.h)
                       ELSE /\ w' = [wl EXCEPT ![job.h] =
                                       [i \in Waits |-> IF @[i] = "ready" THEN "none" ELSE @[i]]]
                            /\ queue' = SelectSeq(rest, LAMBDA x : x.kind = "start" \/ x.h # job.h)
                            /\ started' = ran

\* Handler g is posted: dropped once closed, run at once on an idle box, else queued.
Post(g) ==
    /\ pc[g] = "new"
    /\ posted' = Append(posted, g)
    /\ \E f \in {"post", "throws", "ask"} : form' = [form EXCEPT ![g] = f]
    /\ CASE closed ->
              /\ pc' = [pc EXCEPT ![g] = "dropped"]
              /\ answer' = IF form'[g] = "ask" THEN [answer EXCEPT ![g] = "stale"] ELSE answer
              /\ UNCHANGED <<holder, queue, started, said>>
         [] holder = 0 /\ form'[g] = "throws" ->
              /\ pc' = [pc EXCEPT ![g] = "threw"]
              /\ said' = [said EXCEPT ![g] = "poster"]
              /\ started' = Append(started, g)
              /\ UNCHANGED <<holder, queue, answer>>
         [] holder = 0 ->
              /\ pc' = [pc EXCEPT ![g] = "running"]
              /\ holder' = g
              /\ started' = Append(started, g)
              /\ UNCHANGED <<queue, said, answer>>
         [] OTHER ->
              /\ pc' = [pc EXCEPT ![g] = "queued"]
              /\ queue' = IF Bug("post_lost_when_busy") THEN queue
                          ELSE Append(queue, [kind |-> "start", h |-> g, i |-> 0])
              /\ UNCHANGED <<holder, started, said, answer>>
    /\ UNCHANGED <<closed, waited, w, side>>

AppPosts(g) == Post(g)

HandlerPosts(h, g) ==
    /\ holder = h /\ pc[h] = "running"
    /\ Post(g)

\* Handler h, holding the turn, waits: its turn ends (STALE at once once closed).
HandlerWaits(h) ==
    /\ holder = h /\ pc[h] = "running" /\ waited[h] < MaxWaits /\ w[h][1] = "none"
    /\ TurnFreed([pc EXCEPT ![h] = IF closed THEN "stale" ELSE "out"],
                 [w EXCEPT ![h][1] = IF closed THEN "none" ELSE "waiting"], said)
    /\ waited' = [waited EXCEPT ![h] = @ + 1]
    /\ answer' = IF closed /\ form[h] = "ask" THEN [answer EXCEPT ![h] = "stale"] ELSE answer
    /\ UNCHANGED <<closed, posted, form, side>>

\* Handler h, holding the turn, ends: it returns, or it fails (a posted one's rejection is
\* unhandled, an asked one's is its ask's).
HandlerEnds(h) ==
    /\ holder = h /\ pc[h] = "running"
    /\ \E how \in {"done", "failed"} :
          /\ IF how = "failed" /\ Bug("reject_keeps_turn")
             THEN /\ pc' = [pc EXCEPT ![h] = how]
                  /\ UNCHANGED <<holder, queue, started, w>>
                  /\ said' = [said EXCEPT ![h] = IF form[h] = "ask" THEN @ ELSE "unhandled"]
             ELSE TurnFreed([pc EXCEPT ![h] = how], w,
                            IF how = "failed" /\ form[h] # "ask" /\ ~Bug("reject_unheard")
                            THEN [said EXCEPT ![h] = "unhandled"] ELSE said)
          /\ answer' = IF form[h] = "ask" /\ ~(how = "failed" /\ Bug("ask_reject_hangs"))
                       THEN [answer EXCEPT ![h] = IF how = "done" THEN "value" ELSE "error"]
                       ELSE answer
    /\ UNCHANGED <<closed, posted, waited, form, side>>

\* What one of handler h's waits waits on settles, with a value or a rejection: the app's work ends.
WorkSettled(h) ==
    /\ \E i \in Waits, how \in {"settled", "rejected"} :
          /\ w[h][i] = "waiting"
          /\ w' = [w EXCEPT ![h][i] = how]
    /\ UNCHANGED <<pc, holder, queue, closed, posted, started, waited, form, said, answer, side>>

\* The box hands back one of handler h's settled waits: at once to a handler that ended or that
\* holds the turn; with the turn on an idle box; else it queues.
TakenBack(h) ==
    /\ \E i \in Waits :
          /\ w[h][i] \in {"settled", "rejected"}
          /\ CASE SeenEnded(h, pc) \/ holder = h ->
                    /\ w' = [w EXCEPT ![h][i] = "none"]
                    /\ UNCHANGED <<pc, holder, queue>>
               [] holder = 0 \/ (w[h][i] = "rejected" /\ Bug("reject_skips_turn")) ->
                    /\ w' = [w EXCEPT ![h][i] = "none"]
                    /\ pc' = [pc EXCEPT ![h] = IF @ \in Ended THEN @ ELSE "running"]
                    /\ holder' = IF holder = 0 THEN h ELSE holder
                    /\ UNCHANGED queue
               [] OTHER ->
                    /\ w' = [w EXCEPT ![h][i] = IF Bug("busy_take_back_lost") THEN "lost" ELSE "ready"]
                    /\ queue' = CASE Bug("busy_take_back_lost") -> queue
                                  [] Bug("resume_cuts_line") -> <<[kind |-> "resume", h |-> h, i |-> i]>> \o queue
                                  [] OTHER -> Append(queue, [kind |-> "resume", h |-> h, i |-> i])
                    /\ UNCHANGED <<pc, holder>>
    /\ UNCHANGED <<closed, posted, started, waited, form, said, answer, side>>

\* The owner closes: the queue is dropped, every wait gives STALE; a handler running goes on.
OwnerCloses ==
    /\ ~closed
    /\ closed' = TRUE
    /\ queue' = <<>>
    /\ w' = [h \in Handlers |-> [i \in Waits |->
               IF w[h][i] \in Unheard \cup {"lost"} /\ ~Bug("close_keeps_waits") THEN "none" ELSE w[h][i]]]
    /\ pc' = [h \in Handlers |->
           CASE pc[h] = "queued" -> "dropped"
             [] pc[h] = "out" /\ ~Bug("close_keeps_waits") -> "stale"
             [] OTHER -> pc[h]]
    /\ answer' = [h \in Handlers |->
           IF form[h] = "ask" /\ pc'[h] \in {"dropped", "stale"} /\ pc[h] # pc'[h]
           THEN "stale" ELSE answer[h]]
    /\ UNCHANGED <<holder, posted, started, waited, form, said, side>>

\* Handler h, out or ended, waits again from outside its turn (the second half of a `Promise.all`,
\* a timer it left behind): it ends nobody's turn.
WaitsOutside(h) ==
    /\ pc[h] \in {"out", "done"} /\ ~side /\ w[h][2] = "none"
    /\ side' = TRUE
    /\ LET wv == [w EXCEPT ![h][2] = IF closed THEN "none" ELSE "waiting"] IN
       IF Bug("outside_wait_ends_turn") /\ holder # 0
       THEN TurnFreed(pc, wv, said)
       ELSE /\ w' = wv
            /\ UNCHANGED <<holder, queue, pc, started, said>>
    /\ UNCHANGED <<closed, posted, waited, form, answer>>

\* Handler h's code, out, ends without hearing its wait (one it did not await).
LetsGo(h) ==
    /\ pc[h] = "out"
    /\ pc' = [pc EXCEPT ![h] = "done"]
    /\ answer' = IF form[h] = "ask" THEN [answer EXCEPT ![h] = "value"] ELSE answer
    /\ UNCHANGED <<holder, queue, closed, posted, started, waited, w, form, said, side>>

App ==
    \/ \E g \in Handlers : AppPosts(g)
    \/ \E h \in Handlers : \E g \in Handlers \ {h} : HandlerPosts(h, g)
    \/ \E h \in Handlers : WaitsOutside(h)
    \/ \E h \in Handlers : LetsGo(h)
    \/ OwnerCloses

\* What each handler is owed, from its post until it is done, failed, dropped or STALE: its turn
\* comes, its turn returns (it waits or ends); and for each of its waits, until it is heard or
\* STALE: what it waits on settles, and the box hands it back.
Owers == Handlers
Busy(h) == pc[h] \notin {"new", "done", "failed", "dropped", "stale", "threw"}
           \/ \E i \in Waits : w[h][i] \in Unheard \cup {"lost"}
OwedBy(h) == HandlerWaits(h) \/ HandlerEnds(h) \/ WorkSettled(h) \/ TakenBack(h)

OneTurn == P!OneTurn({h \in Handlers : pc[h] = "running"})
NothingStuck == P!NothingStuck(holder = 0, queue)
SettledOnceClosed ==
    P!SettledOnceClosed(closed, {h \in Handlers : pc[h] = "queued"
                                                \/ \E i \in Waits : w[h][i] \in Unheard \cup {"lost"}})
RejectionHeard == \A h \in Handlers :
    form[h] # "ask" => P!RejectionHeard(pc[h] = "failed", said[h])
AskAnswered == \A h \in Handlers :
    form[h] = "ask" => /\ P!AskAnswered(pc[h] \in {"dropped", "stale"}, pc[h] = "done", answer[h])
                       /\ P!AskRejects(pc[h] = "failed", answer[h])
OutsideWaitTakesNoTurn ==
    [][P!TakesNoTurn(side # side', <<holder, queue>> = <<holder', queue'>>)]_vars
JoinsAtTheBack == [][P!AfterWhatIsAhead(queue, queue')]_vars
GetsItsTurn == \A h \in Handlers :
    P!AsksATurn(pc[h] = "queued", pc[h] \in {"running", "threw"}, pc[h] = "dropped")
        ~> P!GetsATurn(pc[h] = "queued", pc[h] \in {"running", "threw"}, pc[h] = "dropped")
WaitHeard == \A h \in Handlers : \A i \in Waits :
    P!AsksATurn(w[h][i] \in Unheard \cup {"lost"}, w[h][i] = "none", FALSE)
        ~> P!GetsATurn(w[h][i] \in Unheard \cup {"lost"}, w[h][i] = "none", FALSE)
====

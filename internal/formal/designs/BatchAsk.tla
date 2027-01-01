---- MODULE BatchAsk ----
\* A chain's reads and its adapters' batches (packages/flags/src/session.ts: the batch machine per
\* non-local adapter, `collecting -> asking -> answered`, the chain's budget and the session's end).
\*
\* One session, with a remote adapter that handles one flag (`h`), a local adapter that handles
\* another (`l`), and a flag neither handles (`u`). Reads come one after another (the app's step),
\* each for one flag. A read of `l` is answered at once by the local adapter. A read of `u` skips
\* both adapters before anything is resolved for it, and the floor answers it at once. A read of `h`
\* is put in the batch the adapter collects in this tick: the first opens it, and the move to
\* `asking` is scheduled (owed); a read while a call is out goes into the next batch. The first
\* remote query starts the chain's budget, whose timer fires (owed). The tick asks the adapter once
\* for its whole batch; once the budget is spent, a tick asks nothing and the floor answers its
\* reads. A call lands (owed) with an answer or a failure (a throw, a timeout: the floor answers),
\* then the next batch, if any, is collected. The chain may end (the app's step): its reads still
\* waiting go STALE, the budget's timer is cleared, and a call out still lands, deciding nothing.
\*
\* Not modelled: more than one remote adapter (each has its own machine), the adapter's own timeout
\* (a failure stands for it), `batch.max` (a batch split into calls in one tick is one tick's calls),
\* context adapters' own calls (a resolution is counted, not walked), and `io.once`.
EXTENDS Prelude, Planted

CONSTANTS MaxReads

Reads == 1..MaxReads
Batches == 1..(MaxReads + 1)
Names == {"h", "l", "u"}
Lands == {"answer", "fail"}

\* rd: each read: where it is ("idle", "waiting", "answered", "stale"), its flag, its batch, whether
\* it was in a call, and who answered it. bt: the remote adapter's machine ("idle", "collecting",
\* "asking", "ended" once the chain ended). cur: the batch reads join now. out: the batch whose call
\* is out (0: none). calls: the calls each batch made. budget: "unset", "running", "spent",
\* "cleared". ended: the chain ended. ctx: contexts resolved for a query no adapter handles. spentcall:
\* a call went out after the budget was spent. late: something was decided after the chain ended.
VARIABLES rd, bt, cur, out, calls, budget, ended, ctx, spentcall, late

vars == <<rd, bt, cur, out, calls, budget, ended, ctx, spentcall, late>>

P == INSTANCE BatchAskPromise

Idle == [st |-> "idle", n |-> "u", b |-> 0, asked |-> FALSE, by |-> "none"]

Init ==
    /\ rd = [i \in Reads |-> Idle]
    /\ bt = "idle"
    /\ cur = 1
    /\ out = 0
    /\ calls = [b \in Batches |-> 0]
    /\ budget = "unset"
    /\ ended = FALSE
    /\ ctx = 0
    /\ spentcall = FALSE
    /\ late = FALSE

Waiting(b) == {i \in Reads : rd[i].st = "waiting" /\ rd[i].b = b}

\* Read i of flag n (reads come in order).
Read(i, n) ==
    /\ ~ended
    /\ rd[i].st = "idle"
    /\ \A j \in Reads : j < i => rd[j].st # "idle"
    /\ LET remote == n = "h" \/ (n = "l" /\ Bug("local_waits_tick")) IN
       IF remote /\ budget # "spent"
       THEN LET b == IF bt = "asking" /\ Bug("lost_between_ticks") THEN out ELSE cur IN
            /\ rd' = [rd EXCEPT ![i] = [st |-> "waiting", n |-> n, b |-> b, asked |-> FALSE,
                                        by |-> "none"]]
            /\ bt' = IF bt = "idle" THEN "collecting" ELSE bt
            /\ budget' = IF budget = "unset" THEN "running" ELSE budget
            /\ UNCHANGED <<cur, out, calls, ended, ctx, spentcall, late>>
       ELSE /\ rd' = [rd EXCEPT ![i] = [st |-> "answered", n |-> n, b |-> 0, asked |-> FALSE,
                                        by |-> IF n = "l" THEN "local" ELSE "floor"]]
            /\ ctx' = IF n = "u" /\ Bug("context_before_handles") THEN ctx + 1 ELSE ctx
            /\ UNCHANGED <<bt, cur, out, calls, budget, ended, spentcall, late>>

\* The chain ends: its waiting reads go STALE, its budget's timer is cleared.
End ==
    /\ ~ended
    /\ ended' = TRUE
    /\ rd' = [i \in Reads |-> IF rd[i].st = "waiting" THEN [rd[i] EXCEPT !.st = "stale"] ELSE rd[i]]
    /\ bt' = "ended"
    /\ budget' = IF budget = "running" THEN "cleared" ELSE budget
    /\ UNCHANGED <<cur, out, calls, ctx, spentcall, late>>

App ==
    \/ \E i \in Reads, n \in Names : Read(i, n)
    \/ End

\* The scheduled move to `asking`: one call for the whole batch (with ask_per_read, one per read);
\* with the budget spent, no call, and the floor answers the batch.
Tick ==
    /\ bt = "collecting"
    /\ ~Bug("tick_lost")
    /\ LET w == Waiting(cur) IN
       IF budget = "spent" /\ ~Bug("asks_past_budget")
       THEN /\ rd' = [i \in Reads |-> IF i \in w THEN [rd[i] EXCEPT !.st = "answered", !.by = "floor"]
                                      ELSE rd[i]]
            /\ bt' = "idle"
            /\ cur' = cur + 1
            /\ UNCHANGED <<out, calls, spentcall>>
       ELSE /\ rd' = [i \in Reads |-> IF i \in w THEN [rd[i] EXCEPT !.asked = TRUE] ELSE rd[i]]
            /\ bt' = "asking"
            /\ out' = cur
            /\ cur' = cur + 1
            /\ calls' = [calls EXCEPT ![cur] = @ + (IF Bug("ask_per_read") THEN Cardinality(w) ELSE 1)]
            /\ spentcall' = (spentcall \/ budget = "spent")
    /\ UNCHANGED <<budget, ended, ctx, late>>

\* The call out lands: its reads are answered (by the adapter, or by the floor when it failed), and
\* the next batch, if any read waits in it, is collected. After the chain ended it decides nothing
\* (with decide_after_end, its answer is kept).
Land(o) ==
    /\ out # 0
    /\ out' = 0
    /\ IF ended
       THEN /\ late' = (late \/ (o = "answer" /\ Bug("decide_after_end")))
            /\ UNCHANGED <<rd, bt>>
       ELSE /\ rd' = [i \in Reads |-> IF i \in Waiting(out)
                                      THEN [rd[i] EXCEPT !.st = "answered",
                                                         !.by = IF o = "answer"
                                                                THEN (IF rd[i].n = "l" THEN "local" ELSE "adapter")
                                                                ELSE "floor"]
                                      ELSE rd[i]]
            /\ bt' = IF Waiting(cur) # {} THEN "collecting" ELSE "idle"
            /\ UNCHANGED late
    /\ UNCHANGED <<cur, calls, budget, ended, ctx, spentcall>>

\* The budget's timer fires.
Spends ==
    /\ budget = "running"
    /\ budget' = "spent"
    /\ UNCHANGED <<rd, bt, cur, out, calls, ended, ctx, spentcall, late>>

\* What is owed: the batch moves on (a tick, a call landing) while it collects, asks or has a call
\* out; the budget's timer fires while it runs.
Owers == {"batch", "budget"}
Busy(o) ==
    IF o = "batch" THEN bt \in {"collecting", "asking"} \/ out # 0
    ELSE budget = "running"
OwedBy(o) ==
    \/ o = "batch" /\ Tick
    \/ o = "batch" /\ \E x \in Lands : Land(x)
    \/ o = "budget" /\ Spends

OneCallPerTick == \A b \in Batches : P!OneCallPerTick(calls[b])
NoLostQuery == \A i \in Reads : P!NoLostQuery(rd[i].st = "answered" /\ rd[i].by = "adapter", rd[i].asked)
BudgetStops == P!BudgetStops(spentcall)
StaleOnEnd == P!StaleOnEnd(late)
HandlesFirst == P!HandlesFirst(ctx)
LocalNoTick == \A i \in Reads : rd[i].n = "l" => P!LocalNoTick(rd[i].st = "waiting")
ReadSettles == \A i \in Reads : ~P!Settled(rd[i].st = "waiting") ~> P!Settled(rd[i].st = "waiting")
====

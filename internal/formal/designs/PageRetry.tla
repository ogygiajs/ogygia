---- MODULE PageRetry ----
\* A page's failed holes and the one try they wait for together (packages/core/src/runtime/
\* hole-retries.ts: HoleRetries.wait, answered, failed, left, #wait_for, #try, #give_up). It moves
\* the page-retry machine, read from its generated module.
\*
\* A hole on the page asks (the app's step), riding a batch or alone. An ask out lands (the
\* network's step): answered, or failed, and a hole whose ask failed waits with the page's other
\* failed holes. The page's timer fires (its step): the try goes to every waiting hole that rides a
\* batch, else to the one that began to wait first, and spends one of the page's budget; with no
\* hole waiting, or the budget spent, or the policy's tries spent, the page gives every waiting hole
\* up together. A hole the try went to sends its ask (its step), or hands the try back (the app's step:
\* it waits to be seen or clicked, so it sends nothing for it): when no hole of the try sent one,
\* the try is handed back, its spend given back and not counted, and the next waiting hole is tried.
\* An answer to a hole the try went to lets every waiting hole ask (the code spreads them over a
\* short random delay: the model does not count time), and gives its spend back. A try out past the
\* server's deadline counts as failed. A hole leaves the page whenever the app takes it off.
\* A hole let go to ask, a hole that handed the try back, and a hole that left are done here: what
\* each asks next is its own (RegionHole.tla), outside the page's try.
EXTENDS Prelude, Planted

CONSTANTS N, Attempts, Budget

Holes == 1..N

Phase == INSTANCE Machine_core_hole_retries_page_retry WITH state <- "calm", stopped <- FALSE

\* What a hole is to the page: `idle` (not asked), `asks` (its ask is out), `waiting`, `going` (the
\* try went to it), `sent` (its ask for the try is out), and done: `filled`, `free` (let go to ask),
\* `given_up`, `away` (handed the try back), `gone` (left the page).
Live == {"asks", "waiting", "going", "sent"}

\* `line`: the waiting holes, in the order they began to wait (the code's list of waiters).
VARIABLES phase, tries, going, failed, spent, fails, fails_all, hole, batch, line

vars == <<phase, tries, going, failed, spent, fails, fails_all, hole, batch, line>>

P == INSTANCE PageRetryPromise

Min(S) == CHOOSE h \in S : \A x \in S : h <= x
Waiting(h_of) == {h \in Holes : h_of[h] = "waiting"}

Init ==
    /\ phase = Phase!Initial
    /\ tries = 0
    /\ going = {}
    /\ failed = {}
    /\ spent = 0
    /\ fails = 0
    /\ fails_all = 0
    /\ hole = [h \in Holes |-> "idle"]
    /\ batch = [h \in Holes |-> FALSE]
    /\ line = <<>>

\* Every step keeps `line` the waiting holes in the order they began to wait: a hole that stops
\* waiting leaves it, and the one that begins to wait joins its end. A step makes at most one.
Lined ==
    LET kept == SelectSeq(line, LAMBDA x : hole'[x] = "waiting")
        new == {x \in Holes : hole'[x] = "waiting" /\ hole[x] # "waiting"} IN
    /\ Cardinality(new) <= 1
    /\ line' = IF new = {} THEN kept ELSE Append(kept, CHOOSE x \in new : TRUE)

\* Every move of the page is along an arrow of its machine.
Arrows == phase' # phase => phase' \in Phase!Steps[phase]

\* #give_up: the page is calm, and every hole that waits is given up.
GiveUp(after) ==
    /\ phase' = "calm"
    /\ tries' = 0
    /\ fails' = 0
    /\ LET w == Waiting(after)
           up == IF Bug("give_up_one") /\ w # {} THEN {Min(w)} ELSE w IN
       hole' = [h \in Holes |-> IF h \in up THEN "given_up" ELSE after[h]]

\* #wait_for(t): the next try is due, unless the policy's tries are spent; `f` tries failed so far.
WaitFor(t, after, f) ==
    IF t + 1 >= Attempts THEN GiveUp(after)
    ELSE /\ phase' = "waiting"
         /\ tries' = t
         /\ fails' = f
         /\ hole' = after

\* The try out is over and failed: the next wait counts it.
TryFails(after) ==
    /\ fails_all' = fails_all + 1
    /\ failed' = {}
    /\ WaitFor(tries, after, fails + 1)
    /\ UNCHANGED spent

\* HoleRetries.left: a hole of the try sends nothing for it (it waits for its trigger, or it left).
\* The last of the try to do so with none failed hands the try back: its spend given back, and the
\* next waiting hole tried at once, the try not counted.
HandedBack(h, after) ==
    IF phase = "trying" /\ h \in going
    THEN /\ going' = going \ {h}
         /\ IF going' # {}
            THEN /\ hole' = after
                 /\ UNCHANGED <<phase, tries, failed, spent, fails, fails_all>>
            ELSE IF failed # {}
            THEN TryFails(after)
            ELSE /\ spent' = IF Bug("left_keeps_spend") THEN spent ELSE spent - 1
                 /\ failed' = {}
                 /\ WaitFor(IF Bug("left_counts_try") THEN tries ELSE tries - 1, after, fails)
                 /\ UNCHANGED fails_all
    ELSE /\ hole' = after
         /\ UNCHANGED <<phase, tries, going, failed, spent, fails, fails_all>>

\* A hole on the page asks, riding a batch or alone.
Asks(h) ==
    /\ hole[h] = "idle"
    /\ hole' = [hole EXCEPT ![h] = "asks"]
    /\ \E b \in BOOLEAN : batch' = [batch EXCEPT ![h] = b]
    /\ UNCHANGED <<phase, tries, going, failed, spent, fails, fails_all>>
    /\ Lined

\* A hole the try went to waits to be seen or clicked: it hands the try back.
HandsBack(h) ==
    /\ hole[h] = "going"
    /\ HandedBack(h, [hole EXCEPT ![h] = "away"])
    /\ UNCHANGED batch
    /\ Lined
    /\ Arrows

\* The app takes a hole off the page: a hole that waits leaves the wait; one the try went to hands
\* it back, whether its ask is out or not.
Leaves(h) ==
    /\ hole[h] \in {"idle"} \cup Live
    /\ LET after == [hole EXCEPT ![h] = "gone"] IN
       IF hole[h] \in {"going", "sent"} THEN HandedBack(h, after)
       ELSE /\ hole' = after
            /\ UNCHANGED <<phase, tries, going, failed, spent, fails, fails_all>>
    /\ UNCHANGED batch
    /\ Lined
    /\ Arrows

App ==
    \/ \E h \in Holes : Asks(h)
    \/ \E h \in Holes : HandsBack(h)
    \/ \E h \in Holes : Leaves(h)

\* A hole's ask lands. Answered: an answer to a hole the try went to calms the page, gives the
\* try's spend back and lets every waiting hole ask. Failed: the hole waits; the page, calm, starts
\* its wait; trying, it counts the hole failed, and the last of the try out ends the try.
Lands(h, ok) ==
    /\ hole[h] \in {"asks", "sent"}
    /\ IF ok
       THEN IF phase = "trying" /\ h \in going
            THEN /\ phase' = "calm"
                 /\ tries' = 0
                 /\ fails' = 0
                 /\ going' = {}
                 /\ failed' = {}
                 /\ spent' = spent - 1
                 /\ hole' = [x \in Holes |->
                               IF x = h THEN "filled"
                               ELSE IF hole[x] = "waiting"
                                       /\ ~(Bug("answer_frees_lone_only") /\ batch[x])
                                    THEN "free"
                               ELSE hole[x]]
                 /\ UNCHANGED fails_all
            ELSE /\ hole' = [hole EXCEPT ![h] = "filled"]
                 /\ UNCHANGED <<phase, tries, going, failed, spent, fails, fails_all>>
       ELSE LET after == [hole EXCEPT ![h] = "waiting"] IN
            CASE phase = "calm" ->
                   /\ WaitFor(0, after, 0)
                   /\ UNCHANGED <<going, failed, spent, fails_all>>
              [] phase = "trying" /\ h \in going ->
                   /\ going' = going \ {h}
                   /\ IF going' = {} THEN TryFails(after)
                      ELSE /\ failed' = failed \cup {h}
                           /\ hole' = after
                           /\ UNCHANGED <<phase, tries, spent, fails, fails_all>>
              [] OTHER ->
                   /\ hole' = after
                   /\ UNCHANGED <<phase, tries, going, failed, spent, fails, fails_all>>
    /\ UNCHANGED batch
    /\ Lined
    /\ Arrows

\* The hole the try went to sends its ask.
Sends(h) ==
    /\ hole[h] = "going"
    /\ hole' = [hole EXCEPT ![h] = "sent"]
    /\ UNCHANGED <<phase, tries, going, failed, spent, fails, fails_all, batch>>
    /\ Lined

\* The page's timer fires: the try goes to every waiting hole that rides a batch, else to the one
\* that began to wait first, and spends one of the budget; or, with none waiting or the budget
\* spent, the page gives them up.
Fires ==
    /\ phase = "waiting"
    /\ ~Bug("try_timer_lost")
    /\ LET w == Waiting(hole) IN
       IF w = {} \/ spent >= Budget
       THEN /\ GiveUp(hole)
            /\ UNCHANGED <<going, failed, spent, fails_all>>
       ELSE LET b == {x \in w : batch[x]}
                g == IF b # {} THEN b ELSE {Head(line)} IN
            /\ phase' = "trying"
            /\ tries' = tries + 1
            /\ going' = g
            /\ failed' = {}
            /\ spent' = spent + 1
            /\ hole' = [x \in Holes |-> IF x \in g THEN "going" ELSE hole[x]]
            /\ UNCHANGED <<fails, fails_all>>
    /\ UNCHANGED batch
    /\ Lined
    /\ Arrows

\* The try is out past the server's deadline: it counts as failed. Its holes' asks still land.
Deadline ==
    /\ phase = "trying"
    /\ going' = {}
    /\ TryFails(hole)
    /\ UNCHANGED batch
    /\ Lined
    /\ Arrows

\* What is owed: the page's timers (the try, the deadline) while it is not calm or a hole is not
\* done with it, and each hole's ask out lands, and a hole the try went to sends.
Owers == {<<"page", 0>>} \cup {<<"hole", h>> : h \in Holes}
Busy(o) == IF o[1] = "page" THEN phase # "calm" \/ \E h \in Holes : hole[h] \in Live
           ELSE hole[o[2]] \in Live
OwedBy(o) ==
    \/ o[1] = "page" /\ (Fires \/ Deadline)
    \/ o[1] = "hole" /\ (Sends(o[2]) \/ \E ok \in BOOLEAN : Lands(o[2], ok))

BudgetOnlyForFailed == P!BudgetOnlyForFailed(spent, fails_all, phase = "trying")
CountsOnlyWhatWasSent == P!CountsOnlyWhatWasSent(tries, fails, phase = "trying")
LetGoTogether == P!LetGoTogether(phase = "calm", Waiting(hole) # {})
Settles == \A h \in Holes : ~P!Settles(hole[h] = "waiting") ~> P!Settles(hole[h] = "waiting")
====

---- MODULE Outbox ----
\* An outbox with `inOrder` and an `id` per item (packages/machine/src/outbox.ts, over a mailbox and
\* a flights; policy.ts for the tries). A try is applied and answered, applied with its reply lost,
\* or not applied. A failed try is tried again while tries are left, else given up. The receiver
\* applies an id once and drops a second copy. Without `inOrder` (`inorder` FALSE, chosen as it is
\* made) each put starts its send at once, beside the others. A put of an id still out joins its
\* send (`joins`). A send's deadline may come (`past`): its try out is aborted and it is given up.
EXTENDS Prelude, Planted

CONSTANTS Items, Attempts

VARIABLES result, line, sending, tries, applied, gave_up, put_order, start_order, inorder, joins, past

vars == <<result, line, sending, tries, applied, gave_up, put_order, start_order, inorder, joins, past>>

P == INSTANCE OutboxPromise

Init ==
    /\ result = [i \in Items |-> "none"]
    /\ line = <<>>
    /\ sending = {}
    /\ tries = [i \in Items |-> 0]
    /\ applied = [i \in Items |-> 0]
    /\ gave_up = [i \in Items |-> 0]
    /\ put_order = <<>>
    /\ start_order = <<>>
    /\ inorder \in BOOLEAN
    /\ joins = [i \in Items |-> 0]
    /\ past = [i \in Items |-> FALSE]

\* Item i's send ends with `r`; the next in line starts.
Finish(i, r) ==
    LET rest == sending \ {i}
        next == IF Bug("out_of_order") THEN line[Len(line)] ELSE Head(line)
    IN /\ result' = [result EXCEPT ![i] = r]
       /\ IF line # <<>> /\ rest = {} /\ ~Bug("finish_keeps_line")
          THEN /\ sending' = {next}
               /\ line' = SelectSeq(line, LAMBDA x : x # next)
               /\ start_order' = Append(start_order, next)
               /\ tries' = [tries EXCEPT ![next] = 1]
          ELSE /\ sending' = rest
               /\ UNCHANGED <<line, start_order, tries>>

Puts(i) ==
    /\ result[i] = "none"
    /\ put_order' = Append(put_order, i)
    /\ result' = [result EXCEPT ![i] = "out"]
    /\ IF \/ ~inorder /\ ~Bug("unordered_waits")
          \/ line = <<>> /\ (sending = {} \/ Bug("two_at_once"))
       THEN /\ sending' = sending \cup {i}
            /\ start_order' = Append(start_order, i)
            /\ tries' = [tries EXCEPT ![i] = 1]
            /\ UNCHANGED line
       ELSE /\ line' = Append(line, i)
            /\ UNCHANGED <<sending, start_order, tries>>
    /\ UNCHANGED <<applied, gave_up, inorder, joins, past>>

\* A put of an id whose send is still out: it joins that send.
Joins(i) ==
    /\ result[i] = "out" /\ joins[i] = 0
    /\ joins' = [joins EXCEPT ![i] = 1]
    /\ IF Bug("join_sends_again") /\ i \in sending
       THEN /\ start_order' = Append(start_order, i)
            /\ tries' = [tries EXCEPT ![i] = 1]
       ELSE UNCHANGED <<start_order, tries>>
    /\ UNCHANGED <<result, line, sending, applied, gave_up, put_order, inorder, past>>

\* The deadline of item i's send comes: its try out is aborted, and it is given up.
DeadlineComes(i) ==
    /\ i \in sending /\ ~past[i]
    /\ past' = [past EXCEPT ![i] = TRUE]
    /\ IF Bug("deadline_ignored")
       THEN UNCHANGED <<result, line, sending, tries, gave_up, start_order>>
       ELSE /\ gave_up' = [gave_up EXCEPT ![i] = @ + 1]
            /\ Finish(i, "false")
    /\ UNCHANGED <<applied, put_order, inorder, joins>>

Applied(i) == applied' = [applied EXCEPT ![i] = IF @ = 0 \/ Bug("no_dedupe") THEN @ + 1 ELSE @]

\* A try failed: tried again while tries are left, else given up.
Failed(i) ==
    IF tries[i] < Attempts \/ Bug("tries_start_over")
    THEN IF Bug("drop_on_fail")
         THEN Finish(i, "out") /\ UNCHANGED gave_up
         ELSE /\ tries' = [tries EXCEPT ![i] = IF @ < Attempts THEN @ + 1 ELSE 1]
              /\ UNCHANGED <<result, line, sending, start_order, gave_up>>
    ELSE /\ gave_up' = [gave_up EXCEPT ![i] = @ + (IF Bug("give_up_twice") THEN 2 ELSE 1)]
         /\ Finish(i, "false")

TryApplied(i) ==
    /\ i \in sending
    /\ Applied(i)
    /\ Finish(i, "true")
    /\ UNCHANGED <<gave_up, put_order, inorder, joins, past>>

TryAppliedReplyLost(i) ==
    /\ i \in sending
    /\ Applied(i)
    /\ Failed(i)
    /\ UNCHANGED <<put_order, inorder, joins, past>>

TryNotApplied(i) ==
    /\ i \in sending
    /\ IF Bug("true_on_fail") THEN Finish(i, "true") /\ UNCHANGED gave_up ELSE Failed(i)
    /\ UNCHANGED <<applied, put_order, inorder, joins, past>>

App ==
    \/ \E i \in Items : Puts(i)
    \/ \E i \in Items : Joins(i)
    \/ \E i \in Items : DeadlineComes(i)

\* What each item is owed: its try comes back, one way or another (applied, applied with its reply
\* lost, or not applied; giveUp hears "a send that ran out of tries or time").
Owers == Items
Busy(i) == result[i] = "out"
OwedBy(i) == TryApplied(i) \/ TryAppliedReplyLost(i) \/ TryNotApplied(i)

NothingDropped == (sending = {} /\ line = <<>>) => \A i \in Items : P!Answered(result[i])
DoneMeansApplied == \A i \in Items : P!DoneMeansApplied(result[i], applied[i])
AppliedOnce == \A i \in Items : P!AppliedOnce(applied[i])
InPutOrder == inorder => P!InPutOrder(start_order, put_order)
OneAtATime == inorder => P!OneAtATime(sending)
StartsAtOnce == ~inorder => P!StartsAtOnce(line)
OneSendPerId == P!OneSendPerId(start_order)
GivenUpAtDeadline == \A i \in Items : P!GivenUpAtDeadline(past[i], result[i])
GivenUpOnce == \A i \in Items : P!GivenUpOnce(gave_up[i])
EveryPutAnswered == \A i \in Items : P!Out(result[i]) ~> P!Resolved(result[i])
====

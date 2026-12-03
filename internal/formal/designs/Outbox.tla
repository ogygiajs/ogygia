---- MODULE Outbox ----
\* An outbox with `inOrder` and an `id` per item (packages/machine/src/outbox.ts, over a mailbox and
\* a flights; policy.ts for the tries). A try is applied and answered, applied with its reply lost,
\* or not applied. A failed try is tried again while tries are left, else given up. The receiver
\* applies an id once and drops a second copy.
EXTENDS Prelude, Planted

CONSTANTS Items, Attempts

VARIABLES result, line, sending, tries, applied, gave_up, put_order, start_order

vars == <<result, line, sending, tries, applied, gave_up, put_order, start_order>>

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
    /\ IF line = <<>> /\ (sending = {} \/ Bug("two_at_once"))
       THEN /\ sending' = sending \cup {i}
            /\ start_order' = Append(start_order, i)
            /\ tries' = [tries EXCEPT ![i] = 1]
            /\ UNCHANGED line
       ELSE /\ line' = Append(line, i)
            /\ UNCHANGED <<sending, start_order, tries>>
    /\ UNCHANGED <<applied, gave_up>>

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
    /\ UNCHANGED <<gave_up, put_order>>

TryAppliedReplyLost(i) ==
    /\ i \in sending
    /\ Applied(i)
    /\ Failed(i)
    /\ UNCHANGED put_order

TryNotApplied(i) ==
    /\ i \in sending
    /\ IF Bug("true_on_fail") THEN Finish(i, "true") /\ UNCHANGED gave_up ELSE Failed(i)
    /\ UNCHANGED <<applied, put_order>>

\* Nothing is out or in line: nothing is left to send until the app puts again.
Rests ==
    /\ sending = {}
    /\ line = <<>>
    /\ UNCHANGED vars

\* A try comes back: applied, applied with its reply lost, or not applied.
TryEnds ==
    \/ \E i \in Items : TryApplied(i)
    \/ \E i \in Items : TryAppliedReplyLost(i)
    \/ \E i \in Items : TryNotApplied(i)

\* What the design owes: a try comes back, one way or another (giveUp hears "a send that ran out of
\* tries or time").
Owed == TryEnds

Next ==
    \/ \E i \in Items : Puts(i)
    \/ Owed
    \/ Rests

Spec == Init /\ [][Next]_vars /\ WF_vars(Owed)

NothingDropped == (sending = {} /\ line = <<>>) => \A i \in Items : P!Answered(result[i])
DoneMeansApplied == \A i \in Items : P!DoneMeansApplied(result[i], applied[i])
AppliedOnce == \A i \in Items : P!AppliedOnce(applied[i])
InPutOrder == P!InPutOrder(start_order, put_order)
OneAtATime == P!OneAtATime(sending)
GivenUpOnce == \A i \in Items : P!GivenUpOnce(gave_up[i])
EveryPutAnswered == \A i \in Items : (result[i] = "out") ~> P!Resolved(result[i])
====

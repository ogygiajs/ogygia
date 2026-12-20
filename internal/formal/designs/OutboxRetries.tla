---- MODULE OutboxRetries ----
\* An outbox with an `id` per item, a `retry` policy that waits between tries, and `waitUntil`
\* (packages/machine/src/outbox.ts, over a mailbox and a flights; policy.ts's `under_policy` for the
\* tries and the waits). Outbox.tla settles what a try's answer does (applied, its reply lost, not
\* applied) and the receiver; this design settles what Outbox's leaves out: the wait after a failed
\* try, and what comes during it.
\*
\* A failed try with tries left waits (`waiting`) before the next try goes out. The deadline may
\* come during a try or during a wait: the send is given up, and no try starts after it. With
\* `inOrder` (`inorder`, chosen as it is made) the next in line starts only once the send before it
\* is done or given up: a send waiting to be tried again still holds the line. A put of an id still
\* out (queued, trying or waiting) joins its send. Once a send ended, a later put of its id is a new
\* send (`MaxSends` sends of each id at most). `waitUntil` is handed the work of each put, and holds
\* it until the send ends (`held`).
\*
\* A send given up is two steps: `giveUp` hears it (`ending`), then the id is let go and the line
\* moves (`Release`). `giveUp` is the app's code, called in between, so a put from it comes while
\* the id is still held; nothing else happens inside it.
EXTENDS Prelude, Planted

CONSTANTS Items, Attempts, MaxSends

VARIABLES phase, result, tries, past, puts, joined, held, gave_up, line, inorder,
          put_order, start_order, ending

vars == <<phase, result, tries, past, puts, joined, held, gave_up, line, inorder,
          put_order, start_order, ending>>

P == INSTANCE OutboxRetriesPromise

Init ==
    /\ phase = [i \in Items |-> "idle"]
    /\ result = [i \in Items |-> "none"]
    /\ tries = [i \in Items |-> 0]
    /\ past = [i \in Items |-> FALSE]
    /\ puts = [i \in Items |-> 0]
    /\ joined = [i \in Items |-> FALSE]
    /\ held = [i \in Items |-> FALSE]
    /\ gave_up = [i \in Items |-> 0]
    /\ line = <<>>
    /\ inorder \in BOOLEAN
    /\ put_order = <<>>
    /\ start_order = <<>>
    /\ ending = [who |-> "none", moves |-> FALSE]

\* The sends trying, or waiting to be tried again.
Out == {i \in Items : phase[i] \in {"trying", "waiting"}}

\* No `giveUp` is running.
Calm == ending.who = "none"

\* The sends out: those of `Out`, and one given up whose id is not yet let go.
Sending == Out \cup (IF Calm THEN {} ELSE {ending.who})

\* The phases become `ph`; with `inOrder`, the next in line starts once no send is out in `ph`.
LineMoves(ph, moves) ==
    IF line # <<>> /\ {k \in Items : ph[k] \in {"trying", "waiting"}} = {} /\ moves
    THEN LET next == Head(line) IN
         /\ phase' = [ph EXCEPT ![next] = "trying"]
         /\ line' = Tail(line)
         /\ start_order' = Append(start_order, <<next, puts[next]>>)
         /\ tries' = [tries EXCEPT ![next] = 1]
    ELSE /\ phase' = ph
         /\ UNCHANGED <<line, start_order, tries>>

\* Item i's send is given up: `giveUp` hears it, and the id is let go after (`Release`).
GivesUp(i, moves) ==
    /\ gave_up' = [gave_up EXCEPT ![i] = @ + 1]
    /\ result' = [result EXCEPT ![i] = "false"]
    /\ held' = [held EXCEPT ![i] = FALSE]
    /\ phase' = [phase EXCEPT ![i] = "idle"]
    /\ ending' = [who |-> i, moves |-> moves]
    /\ UNCHANGED <<line, start_order, tries>>

\* A put of an id with no send out: a new send. It starts at once without `inOrder`, or with
\* nothing out and nothing in line; else it waits in line. From `giveUp`, a put of the id given up
\* is a new send too: that send is over.
Puts(i) ==
    /\ phase[i] = "idle" /\ puts[i] < MaxSends
    /\ puts' = [puts EXCEPT ![i] = @ + 1]
    /\ put_order' = Append(put_order, <<i, puts[i] + 1>>)
    /\ IF ending.who = i /\ Bug("give_up_put_joins")
       THEN /\ tries' = [tries EXCEPT ![i] = 0]
            /\ joined' = [joined EXCEPT ![i] = FALSE]
            /\ UNCHANGED <<phase, result, past, held, line, start_order>>
       ELSE IF puts[i] > 0 /\ Bug("done_kept")
       THEN UNCHANGED <<phase, result, tries, past, joined, held, line, start_order>>
       ELSE /\ result' = [result EXCEPT ![i] = "out"]
            /\ held' = [held EXCEPT ![i] = TRUE]
            /\ joined' = [joined EXCEPT ![i] = FALSE]
            /\ past' = [past EXCEPT ![i] = FALSE]
            /\ IF ~inorder \/ (line = <<>> /\ Sending = {})
               THEN /\ phase' = [phase EXCEPT ![i] = "trying"]
                    /\ start_order' = Append(start_order, <<i, puts[i] + 1>>)
                    /\ tries' = [tries EXCEPT ![i] = 1]
                    /\ UNCHANGED line
               ELSE /\ phase' = [phase EXCEPT ![i] = "line"]
                    /\ line' = Append(line, i)
                    /\ tries' = [tries EXCEPT ![i] = 0]
                    /\ UNCHANGED start_order
    /\ UNCHANGED <<gave_up, inorder, ending>>

\* A put of an id whose send is out (in line, trying or waiting): it joins that send.
Joins(i) ==
    /\ result[i] = "out" /\ ~joined[i]
    /\ joined' = [joined EXCEPT ![i] = TRUE]
    /\ IF Bug("join_restarts") /\ phase[i] = "waiting"
       THEN /\ phase' = [phase EXCEPT ![i] = "trying"]
            /\ start_order' = Append(start_order, <<i, puts[i]>>)
            /\ tries' = [tries EXCEPT ![i] = 1]
       ELSE UNCHANGED <<phase, start_order, tries>>
    /\ UNCHANGED <<result, past, puts, held, gave_up, line, inorder, put_order, ending>>

\* The deadline of item i's send comes, during a try or a wait: it is given up.
DeadlineComes(i) ==
    /\ Calm /\ phase[i] \in {"trying", "waiting"} /\ ~past[i]
    /\ past' = [past EXCEPT ![i] = TRUE]
    /\ IF Bug("wait_outlives_deadline") /\ phase[i] = "waiting"
       THEN UNCHANGED <<phase, result, tries, held, gave_up, line, start_order, ending>>
       ELSE GivesUp(i, ~Bug("deadline_keeps_line") \/ phase[i] = "trying")
    /\ UNCHANGED <<puts, joined, inorder, put_order>>

\* `giveUp` returned: item i's id is let go, and with `inOrder` the line moves.
Release(i) ==
    /\ ending.who = i
    /\ ending' = [who |-> "none", moves |-> FALSE]
    /\ LineMoves(phase, ending.moves)
    /\ UNCHANGED <<result, past, puts, joined, held, gave_up, inorder, put_order>>

\* A try of item i is applied: the send is done.
TryApplied(i) ==
    /\ Calm /\ phase[i] = "trying"
    /\ result' = [result EXCEPT ![i] = "true"]
    /\ held' = [held EXCEPT ![i] = FALSE]
    /\ LineMoves([phase EXCEPT ![i] = "idle"], TRUE)
    /\ UNCHANGED <<past, puts, joined, gave_up, inorder, put_order, ending>>

\* A try of item i fails: with tries left it waits, then is tried again; else it is given up.
TryFails(i) ==
    /\ Calm /\ phase[i] = "trying"
    /\ IF IF Bug("one_try_more") THEN tries[i] <= Attempts ELSE tries[i] < Attempts
       THEN IF Bug("no_wait")
            THEN /\ tries' = [tries EXCEPT ![i] = @ + 1]
                 /\ UNCHANGED <<phase, result, held, gave_up, line, start_order, ending>>
            ELSE IF Bug("line_moves_on_wait") /\ line # <<>>
            THEN LET next == Head(line) IN
                 /\ phase' = [phase EXCEPT ![i] = "waiting", ![next] = "trying"]
                 /\ line' = Tail(line)
                 /\ start_order' = Append(start_order, <<next, puts[next]>>)
                 /\ tries' = [tries EXCEPT ![next] = 1]
                 /\ UNCHANGED <<result, held, gave_up, ending>>
            ELSE /\ phase' = [phase EXCEPT ![i] = "waiting"]
                 /\ held' = IF Bug("kept_first_try") THEN [held EXCEPT ![i] = FALSE] ELSE held
                 /\ UNCHANGED <<result, tries, gave_up, line, start_order, ending>>
       ELSE GivesUp(i, TRUE)
    /\ UNCHANGED <<past, puts, joined, inorder, put_order>>

\* Item i's wait ends: the next try goes out.
WaitEnds(i) ==
    /\ Calm /\ phase[i] = "waiting"
    /\ phase' = [phase EXCEPT ![i] = "trying"]
    /\ tries' = [tries EXCEPT ![i] = @ + 1]
    /\ UNCHANGED <<result, past, puts, joined, held, gave_up, line, inorder, put_order, start_order, ending>>

App ==
    \/ \E i \in Items : Puts(i)
    \/ \E i \in Items : Joins(i)
    \/ \E i \in Items : DeadlineComes(i)

\* What each item is owed while its send is out: its try comes back, and its wait ends.
Owers == Items
Busy(i) == result[i] = "out" \/ ending.who = i
OwedBy(i) == TryApplied(i) \/ TryFails(i) \/ WaitEnds(i) \/ Release(i)

\* A send is named by its id and its number among that id's sends.
Sent(i) == {k \in DOMAIN start_order : start_order[k][1] = i}

KeptUntilEnd == \A i \in Items : P!KeptUntilEnd(held[i], result[i])
OneAtATime == inorder => P!OneAtATime(Sending)
OneSendPerId == P!OneSendPerId(start_order)
TriesInAll == \A i \in Items : P!TriesInAll(tries[i], Attempts)
EachPutSends == \A i \in Items : P!EachPutSends(puts[i], Cardinality(Sent(i)) + (IF phase[i] = "line" THEN 1 ELSE 0))
WaitsBeforeRetry == [][\A i \in Items :
    (puts'[i] = puts[i] /\ tries[i] > 0 /\ tries'[i] > tries[i]) => P!WaitsBeforeRetry(phase[i])]_vars
NoTryAfterDeadline == [][\A i \in Items :
    (puts'[i] = puts[i] /\ tries'[i] > tries[i]) => P!NoTryAfterDeadline(past[i])]_vars
====

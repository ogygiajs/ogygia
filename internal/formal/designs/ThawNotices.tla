---- MODULE ThawNotices ----
\* A publish's thaw notices (packages/federation/src/federate.ts: broadcast_thaw, post_thaw and the
\* outbox of publish notices; packages/machine/src/outbox.ts and policy.ts for the tries). The
\* publish puts one notice for each peer into the outbox and returns at once. Each peer's send goes
\* on its own: a try is a signed POST to the peer, which takes it (it applies the notice, or answers
\* a copy of one it applied as taken), refuses it (its store failed to apply a notice it had not
\* applied: it answers 503 and keeps nothing), never answers (the try's 5 s pass), or applies it and its answer is lost (the
\* connection drops). A try that fails waits and goes again while tries are left; past the last,
\* the peer is given up and `federation_thaw_notice_failed` names it. Once every send ended, the
\* broadcast answers with the peers given up.
\*
\* Not modelled: the waits' lengths and their jitter, and the policy's 30 s deadline (Policy's: the
\* tries and the waits between them end well inside it), a put of a notice to a peer whose send of
\* it is still out (it joins it: Outbox's), the receiver's 10 minutes and 10 000 ids, a notice
\* passed on to the receiver's own peers, and a redirect or a refusal for the signature. A refusal
\* here is only the store's 503 for a notice the peer has not applied, so a try refused after the
\* peer applied the notice (a lost answer, then a 401 or a redirect) is not modelled either.
EXTENDS Prelude, Planted

CONSTANTS Peers, MaxTries

VARIABLES published, send, tries, how, applied, kept, said, answered, named

vars == <<published, send, tries, how, applied, kept, said, answered, named>>

P == INSTANCE ThawNoticesPromise

Init ==
    /\ published = FALSE
    /\ send = [p \in Peers |-> "none"]
    /\ tries = [p \in Peers |-> 0]
    /\ how = [p \in Peers |-> "none"]
    /\ applied = [p \in Peers |-> 0]
    /\ kept = [p \in Peers |-> FALSE]
    /\ said = [p \in Peers |-> 0]
    /\ answered = FALSE
    /\ named = {}

\* The app publishes: a notice for each peer is put into the outbox, each send starting at once
\* (with one_queue, only the first: the others start one by one, each once the send before it
\* ended).
Publish ==
    /\ ~published
    /\ published' = TRUE
    /\ IF Bug("one_queue")
       THEN \E q \in Peers :
            /\ send' = [p \in Peers |-> IF p = q THEN "out" ELSE "none"]
            /\ tries' = [p \in Peers |-> IF p = q THEN 1 ELSE 0]
       ELSE /\ send' = [p \in Peers |-> "out"]
            /\ tries' = [p \in Peers |-> 1]
    /\ UNCHANGED <<how, applied, kept, said, answered, named>>

App == Publish

\* Peer p applies the notice and keeps its id, unless it applied it already (a copy).
Apply(p) ==
    IF kept[p] /\ ~Bug("no_dedupe")
    THEN UNCHANGED <<applied, kept>>
    ELSE /\ applied' = [applied EXCEPT ![p] = @ + 1]
         /\ kept' = [kept EXCEPT ![p] = TRUE]

\* Peer p's try failed: it waits to go again while tries are left; past the last it is given up,
\* and said.
Failed(p) ==
    IF \/ tries[p] < MaxTries
       \/ Bug("one_more_try") /\ tries[p] = MaxTries
       \/ Bug("retry_forever")
    THEN /\ send' = [send EXCEPT ![p] = "waiting"]
         /\ said' = [said EXCEPT ![p] = IF Bug("said_each_try") THEN @ + 1 ELSE @]
    ELSE /\ send' = [send EXCEPT ![p] = "missed"]
         /\ said' = [said EXCEPT ![p] = IF Bug("give_up_quiet") THEN @ ELSE @ + 1]

\* Peer p takes the try: it applies the notice (or answers a copy as taken).
Took(p) ==
    /\ send[p] = "out"
    /\ send' = [send EXCEPT ![p] = "took"]
    /\ how' = [how EXCEPT ![p] = "took"]
    /\ Apply(p)
    /\ UNCHANGED <<published, tries, said, answered, named>>

\* Peer p's store fails to apply it: it answers 503. A peer that kept the notice's id answers a copy
\* as taken before its store is asked. (With thaw_answered_on_failed_evict, the peer's invalidate
\* hook swallows its origin evict's failure: the peer answers 200 and keeps the id, and nothing was
\* cleared.)
Refused(p) ==
    /\ send[p] = "out" /\ ~kept[p]
    /\ IF Bug("thaw_answered_on_failed_evict")
       THEN /\ how' = [how EXCEPT ![p] = "took"]
            /\ send' = [send EXCEPT ![p] = "took"]
            /\ kept' = [kept EXCEPT ![p] = TRUE]
            /\ UNCHANGED said
       ELSE /\ how' = [how EXCEPT ![p] = "refused"]
            /\ kept' = [kept EXCEPT ![p] = IF Bug("keep_on_fail") THEN TRUE ELSE @]
            /\ IF Bug("refusal_taken")
               THEN send' = [send EXCEPT ![p] = "took"] /\ UNCHANGED said
               ELSE Failed(p)
    /\ UNCHANGED <<published, tries, applied, answered, named>>

\* Peer p never answers: the try's time runs out.
Silent(p) ==
    /\ send[p] = "out"
    /\ how' = [how EXCEPT ![p] = "silent"]
    /\ Failed(p)
    /\ UNCHANGED <<published, tries, applied, kept, answered, named>>

\* Peer p applies it, and its answer is lost on the way back.
Lost(p) ==
    /\ send[p] = "out"
    /\ how' = [how EXCEPT ![p] = "lost"]
    /\ Apply(p)
    /\ Failed(p)
    /\ UNCHANGED <<published, tries, answered, named>>

\* Peer p's wait between tries ends: the next try goes out.
WaitEnds(p) ==
    /\ send[p] = "waiting" /\ ~Bug("wait_never_ends")
    /\ send' = [send EXCEPT ![p] = "out"]
    /\ tries' = [tries EXCEPT ![p] = IF Bug("retry_forever") /\ @ = MaxTries THEN @ ELSE @ + 1]
    /\ how' = [how EXCEPT ![p] = "none"]
    /\ UNCHANGED <<published, applied, kept, said, answered, named>>

\* Every send ended: the broadcast answers with the peers given up. (With one_queue, the send ahead
\* ended, so the next peer's starts first.)
Answers ==
    /\ published /\ ~answered
    /\ IF Bug("one_queue") /\ \E p \in Peers : send[p] = "none"
       THEN /\ \A q \in Peers : ~P!Out(send[q])
            /\ \E p \in Peers :
                /\ send[p] = "none"
                /\ send' = [send EXCEPT ![p] = "out"]
                /\ tries' = [tries EXCEPT ![p] = 1]
            /\ UNCHANGED <<published, how, applied, kept, said, answered, named>>
       ELSE /\ \A p \in Peers : P!Ended(send[p])
            /\ ~(Bug("missed_hangs") /\ \E p \in Peers : send[p] = "missed")
            /\ answered' = TRUE
            /\ named' = IF Bug("missed_wrong") THEN {p \in Peers : tries[p] > 1}
                        ELSE {p \in Peers : send[p] = "missed"}
            /\ UNCHANGED <<published, send, tries, how, applied, kept, said>>

\* What is owed: each peer's send ends (its tries come back, its waits end), and the broadcast
\* answers once they all did (with one_queue, the next send starts first).
Owers == Peers \cup {"broadcast"}
Busy(o) ==
    IF o \in Peers THEN P!Out(send[o])
    ELSE published /\ ~answered
OwedBy(o) ==
    IF o \in Peers THEN Took(o) \/ Refused(o) \/ Silent(o) \/ Lost(o) \/ WaitEnds(o)
    ELSE Answers

EveryPeer == \A p \in Peers : P!EveryPeer(published, send[p] # "none")
TriedUpTo == \A p \in Peers : P!TriedUpTo(tries[p], MaxTries)
GiveUpSaid == \A p \in Peers : P!GiveUpSaid(send[p] = "missed", said[p])
SaidOnlyMissed == \A p \in Peers : P!SaidOnlyMissed(send[p] = "missed", said[p])
TookMeansApplied == \A p \in Peers : P!TookMeansApplied(send[p] = "took", applied[p])
AppliedOnce == \A p \in Peers : P!AppliedOnce(applied[p])
KeepsOnlyApplied == \A p \in Peers : P!KeepsOnlyApplied(kept[p], applied[p])
MissedNamed == P!MissedNamed(answered, named, {p \in Peers : send[p] = "missed"})
Settles == \A p \in Peers : P!Out(send[p]) ~> P!Ended(send[p])
Answered == ~P!Answers(published, answered) ~> P!Answers(published, answered)
====

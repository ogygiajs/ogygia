---- MODULE Lock ----
\* A lock with owners' tokens (packages/machine/src/lock.ts: take, acquire, free, seize, an aborted
\* acquire). Each take, grant and seize mints a new token; only the token holding the lock frees
\* it, and a free hands it to the first waiter in the same step. A take while the lock is held gets
\* null. Waits are tickets, numbered in the order asked; an aborted one leaves the line.
EXTENDS Prelude, Planted

CONSTANTS Owners, MaxTokens, MaxAsks

VARIABLES cur, minted, tok, queue, asks, granted, took, aborted

vars == <<cur, minted, tok, queue, asks, granted, took, aborted>>

P == INSTANCE LockPromise

Queued(o) == \E i \in DOMAIN queue : queue[i].owner = o
Idle(o) == tok[o] = 0 /\ ~Queued(o)
\* Tokens a take or a seize minted: every other mint is a hand-off, and each hand-off grants one
\* ticket. MaxTokens bounds these alone, so a take or seize after hand-offs mints past MaxTokens.
Issued == minted - Len(granted)

Init ==
    /\ cur = 0
    /\ minted = 0
    /\ tok = [o \in Owners |-> 0]
    /\ queue = <<>>
    /\ asks = 0
    /\ granted = <<>>
    /\ took = [held |-> FALSE, got |-> FALSE]
    /\ aborted = {}

\* take(): a new token when the lock is free, null while it is held (`took`: the last take, whether
\* the lock was held then and whether it got a token).
Takes(o) ==
    /\ Idle(o) /\ Issued < MaxTokens
    /\ took' = [held |-> cur # 0, got |-> cur = 0 \/ Bug("take_while_held")]
    /\ IF cur = 0 \/ Bug("take_while_held")
       THEN /\ minted' = minted + 1
            /\ cur' = minted + 1
            /\ tok' = [tok EXCEPT ![o] = minted + 1]
       ELSE UNCHANGED <<cur, minted, tok>>
    /\ UNCHANGED <<queue, asks, granted, aborted>>

AcquireWaits(o) ==
    /\ Idle(o) /\ cur # 0 /\ asks < MaxAsks
    /\ asks' = asks + 1
    /\ queue' = Append(queue, [owner |-> o, ticket |-> asks + 1])
    /\ UNCHANGED <<cur, minted, tok, granted, took, aborted>>

\* Owner o frees with its token: the holder's free hands the lock on; any other is refused. A
\* hand-off mints a token for an ask, so a run mints at most MaxTokens + MaxAsks.
Frees(o) ==
    /\ tok[o] # 0
    /\ ~(Bug("free_refused_while_waited") /\ tok[o] = cur /\ queue # <<>>)
    /\ IF tok[o] = cur \/ Bug("free_any")
       THEN IF queue # <<>> /\ ~Bug("free_no_handoff")
            THEN /\ LET w == IF Bug("lifo") THEN queue[Len(queue)] ELSE Head(queue) IN
                    /\ minted' = minted + 1
                    /\ cur' = minted + 1
                    /\ tok' = [tok EXCEPT ![o] = 0, ![w.owner] = minted + 1]
                    /\ queue' = SelectSeq(queue, LAMBDA x : x # w)
                    /\ granted' = Append(granted, w.ticket)
            ELSE /\ cur' = 0
                 /\ tok' = [tok EXCEPT ![o] = 0]
                 /\ UNCHANGED <<minted, queue, granted>>
       ELSE /\ tok' = [tok EXCEPT ![o] = 0]
            /\ UNCHANGED <<cur, minted, queue, granted>>
    /\ UNCHANGED <<asks, took, aborted>>

Seizes(o) ==
    /\ Idle(o) /\ Issued < MaxTokens
    /\ minted' = minted + 1
    /\ cur' = IF Bug("token_reused") /\ cur # 0 THEN cur ELSE minted + 1
    /\ tok' = [tok EXCEPT ![o] = IF Bug("token_reused") /\ cur # 0 THEN cur ELSE minted + 1]
    /\ UNCHANGED <<queue, asks, granted, took, aborted>>

\* The signal of o's acquire aborts before its turn: its ask leaves the line.
AcquireAborted(o) ==
    /\ Queued(o)
    /\ LET w == queue[CHOOSE i \in DOMAIN queue : queue[i].owner = o] IN
       aborted' = aborted \cup {w.ticket}
    /\ queue' = IF Bug("abort_keeps_ask") THEN queue ELSE SelectSeq(queue, LAMBDA x : x.owner # o)
    /\ UNCHANGED <<cur, minted, tok, asks, granted, took>>

App ==
    \/ \E o \in Owners : Takes(o)
    \/ \E o \in Owners : AcquireWaits(o)
    \/ \E o \in Owners : Seizes(o)
    \/ \E o \in Owners : AcquireAborted(o)

\* What each owner is owed, from its take, seize or acquire until it frees: waiting, it is served in
\* its turn; holding a token, it frees it once its work ends (`try { ... } finally
\* { free(token) }`). Work that never ends holds the lock for ever, in any lock.
Owers == Owners
Busy(o) == tok[o] # 0 \/ Queued(o)
OwedBy(o) == Frees(o)

Exclusive == P!Exclusive({o \in Owners : tok[o] # 0 /\ tok[o] = cur})
StaleFreeRefused == [][\A o \in Owners :
    P!StaleFreeRefused(tok[o] # 0 /\ tok[o] # cur /\ tok'[o] = 0, cur, cur')]_vars
NoWaitWhileFree == P!NoWaitWhileFree(queue, cur # 0)
InOrderAsked == P!InOrderAsked(granted)
TakeNullWhileHeld == P!NullWhileHeld(took.held, took.got)
AbortedNeverGets == P!NeverGetsOnceAborted(aborted, Range(granted))
WaiterServed == \A o \in Owners : ~P!Served(Queued(o)) ~> P!Served(Queued(o))
====

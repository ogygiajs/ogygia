---- MODULE Lock ----
\* A lock with owners' tokens (packages/machine/src/lock.ts: take, acquire, free, seize, an aborted
\* acquire). Each take, grant and seize mints a new token; only the token holding the lock frees
\* it, and a free hands it to the first waiter in the same step. Waits are tickets, numbered in the
\* order asked.
EXTENDS Prelude, Planted

CONSTANTS Owners, MaxTokens, MaxAsks

VARIABLES cur, minted, tok, queue, asks, granted

vars == <<cur, minted, tok, queue, asks, granted>>

P == INSTANCE LockPromise

Queued(o) == \E i \in DOMAIN queue : queue[i].owner = o
Idle(o) == tok[o] = 0 /\ ~Queued(o)

Init ==
    /\ cur = 0
    /\ minted = 0
    /\ tok = [o \in Owners |-> 0]
    /\ queue = <<>>
    /\ asks = 0
    /\ granted = <<>>

Takes(o) ==
    /\ Idle(o) /\ cur = 0 /\ minted < MaxTokens
    /\ minted' = minted + 1
    /\ cur' = minted + 1
    /\ tok' = [tok EXCEPT ![o] = minted + 1]
    /\ UNCHANGED <<queue, asks, granted>>

AcquireWaits(o) ==
    /\ Idle(o) /\ cur # 0 /\ asks < MaxAsks
    /\ asks' = asks + 1
    /\ queue' = Append(queue, [owner |-> o, ticket |-> asks + 1])
    /\ UNCHANGED <<cur, minted, tok, granted>>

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
    /\ UNCHANGED asks

Seizes(o) ==
    /\ Idle(o) /\ minted < MaxTokens
    /\ minted' = minted + 1
    /\ cur' = IF Bug("token_reused") /\ cur # 0 THEN cur ELSE minted + 1
    /\ tok' = [tok EXCEPT ![o] = IF Bug("token_reused") /\ cur # 0 THEN cur ELSE minted + 1]
    /\ UNCHANGED <<queue, asks, granted>>

AcquireAborted(o) ==
    /\ Queued(o)
    /\ queue' = SelectSeq(queue, LAMBDA x : x.owner # o)
    /\ UNCHANGED <<cur, minted, tok, asks, granted>>

\* The lock is free, nobody waits and no owner holds a token: nothing is left to run until an owner
\* asks again (take and seize mint at most MaxTokens tokens, so a run ends once they are minted).
Rests ==
    /\ cur = 0
    /\ queue = <<>>
    /\ \A o \in Owners : tok[o] = 0
    /\ UNCHANGED vars

\* What the design owes: an owner holding a token frees it once its work ends (`try { ... } finally
\* { free(token) }`). Work that never ends holds the lock for ever, in any lock.
Owed == \E o \in Owners : Frees(o)

Next ==
    \/ \E o \in Owners : Takes(o)
    \/ \E o \in Owners : AcquireWaits(o)
    \/ Owed
    \/ \E o \in Owners : Seizes(o)
    \/ \E o \in Owners : AcquireAborted(o)
    \/ Rests

Spec == Init /\ [][Next]_vars /\ \A o \in Owners : WF_vars(Frees(o))

Exclusive == P!Exclusive({o \in Owners : tok[o] # 0 /\ tok[o] = cur})
StaleFreeRefused == [][\A o \in Owners :
    P!StaleFreeRefused(tok[o] # 0 /\ tok[o] # cur /\ tok'[o] = 0, cur, cur')]_vars
NoWaitWhileFree == P!NoWaitWhileFree(queue, cur # 0)
InOrderAsked == P!InOrderAsked(granted)
WaiterServed == \A o \in Owners : Queued(o) ~> P!Served(Queued(o))
====

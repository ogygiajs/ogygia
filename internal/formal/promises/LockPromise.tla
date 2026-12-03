---- MODULE LockPromise ----
\* What a lock owes its owners, from packages/machine/README.md, its JSDoc and AGENTS.md, with no
\* mechanism.
EXTENDS Prelude

\* AGENTS.md: "Exclusive access ... rules out two owners writing at once": one token works at a time.
Exclusive(holders) == Cardinality(holders) <= 1

\* "A late free from an owner that already lost the lock ... is refused, so it can never free the
\* lock out from under whoever holds it now."
StaleFreeRefused(lost, held_before, held_after) == lost => held_after = held_before

\* free(): "The next waiter, if any, gets it straight away." Nobody waits for a free lock.
NoWaitWhileFree(waiting, held) == waiting # <<>> => held

\* take(): "Takes it now, or `null` when it is held."
NullWhileHeld(held, got) == held => ~got

\* acquire(): "Rejects with the signal's reason once `signal` aborts before its turn (it never gets
\* the lock then)."
NeverGetsOnceAborted(aborted, granted) == aborted \cap granted = {}

\* acquire(): "Takes it as soon as it is free, in the order asked."
InOrderAsked(granted) == \A i, j \in DOMAIN granted : i < j => granted[i] < granted[j]

\* acquire(): "Takes it as soon as it is free": a waiter leaves the line, holding the lock (or
\* STALE, when its signal aborts first).
Served(waiting) == ~waiting
====

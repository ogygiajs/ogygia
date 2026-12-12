---- MODULE ThawNoticesPromise ----
\* What a producer's thaw notices owe it and its peers, from the federation docs' Cross-app thaw
\* page (Delivery, Receiving), the JSDoc of broadcast_thaw (packages/federation/src/federate.ts) and
\* the outbox it sends through (packages/machine/README.md), with no mechanism. A publish sends one
\* notice to each peer; each peer takes it, or is tried again, or is given up.
EXTENDS Prelude

\* Delivery: "A notice goes to every peer in the producer's peers, each through its own queue, and
\* never holds up or fails the publish." Once the publish returned, a send to every peer is out or
\* ended: none waits behind another's.
EveryPeer(published, started) == published => started

\* Delivery: "A peer that doesn't take it is tried up to 4 times".
TriedUpTo(tries, max) == tries <= max

\* Delivery: "After that the producer logs ... federation_thaw_notice_failed". The outbox's giveUp:
\* "Hears a send that ran out of tries or time, once." A peer given up has been said, once.
GiveUpSaid(missed, said) == missed => said = 1

\* The same lines: only a peer that did not take it is said.
SaidOnlyMissed(missed, said) == said > 0 => missed

\* The outbox README: "Done means applied." and "calls it done only when the other side applied
\* it." A peer counted as having taken the notice applied it.
TookMeansApplied(took, applied) == took => applied >= 1

\* Receiving: "A notice is applied once: a copy with the same id within 10 minutes is answered
\* { ok: true, deduped: true }".
AppliedOnce(applied) == applied <= 1

\* Receiving: "When the store fails to clear, the app answers 503 and keeps nothing, so the
\* sender's retry is applied." A peer keeps a notice's id only once it applied it.
KeepsOnlyApplied(kept, applied) == kept => applied >= 1

\* broadcast_thaw: "The names of the peers that did not take it". Once it answers, it names
\* exactly the peers given up.
MissedNamed(answered, named, missed) == answered => named = missed

\* broadcast_thaw waits on each peer's put, and the outbox's put "resolves true once it was applied,
\* false once it was given up": once a notice is published, the broadcast answers.
Answers(published, answered) == published => answered

\* The outbox's put: "resolves true once it was applied, false once it was given up, and never
\* rejects." A send out ends, taken or given up.
Out(send) == send \in {"out", "waiting"}
Ended(send) == send \in {"took", "missed"}
====

---- MODULE OutboxPromise ----
\* What an outbox owes its users, from packages/machine/README.md and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* AGENTS.md: "Work that must be sent, in order, and survive failures ... rules out silently dropped
\* or reordered sends." / put(): "true once applied, false once given up (never rejects)". Once
\* nothing is out, every put has its answer.
Answered(result) == result \in {"none", "true", "false"}

\* "Done means applied. ... calls it done only when the other side applied it."
DoneMeansApplied(result, applied) == result = "true" => applied >= 1

\* "The receiver applies the work first and records its id after ... a second copy of an applied
\* one is dropped."
AppliedOnce(applied) == applied <= 1

\* inOrder: "One send at a time, in put order."
InPutOrder(started, put) == IsPrefix(started, put)
OneAtATime(sending) == Cardinality(sending) <= 1

\* giveUp: "Hears a send that ran out of tries or time, once."
GivenUpOnce(gave_up) == gave_up <= 1

\* put(): "true once applied, false once given up (never rejects)": every put is answered.
Out(result) == result = "out"
Resolved(result) == result \in {"true", "false"}
====

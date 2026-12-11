---- MODULE OutboxPromise ----
\* What an outbox owes its users, from packages/machine/README.md, with no mechanism.
EXTENDS Prelude

\* README: "Work that must be sent, in order, and survive failures" rules out "silently dropped
\* or reordered sends". / put(): "true once applied, false once given up (never rejects)". Once
\* nothing is out, every put has its answer.
Answered(result) == result \in {"none", "true", "false"}

\* "Done means applied." And: "calls it done only when the other side applied it."
DoneMeansApplied(result, applied) == result = "true" => applied >= 1

\* "The receiver applies the work first and records its id after ... a second copy of an applied
\* one is dropped."
AppliedOnce(applied) == applied <= 1

\* inOrder: "One send at a time, in put order."
InPutOrder(started, put) == IsPrefix(started, put)
OneAtATime(sending) == Cardinality(sending) <= 1

\* inOrder: "Default false: sends go out together.": with none, no send waits for another.
StartsAtOnce(waiting) == waiting = <<>>

\* id: "a put of an id still out joins it." / "With `id`, a put of an id whose send is still out
\* (queued or trying) joins it: one send."
\* (A put is never made again once its send is done, so each id is sent at most once.)
OneSendPerId(started) == \A a, b \in DOMAIN started : a < b => started[a] # started[b]

\* "A send that fails is tried again by `retry` ... Its signal aborts at the policy's deadline, as
\* does the try out; no try starts after it. Out of tries (or time), `giveUp` hears it once."
GivenUpAtDeadline(deadline_came, result) == deadline_came => result = "false"

\* giveUp: "Hears a send that ran out of tries or time, once."
GivenUpOnce(gave_up) == gave_up <= 1

\* put(): "true once applied, false once given up (never rejects)": every put is answered.
Out(result) == result = "out"
Resolved(result) == result \in {"true", "false"}
====

---- MODULE OutboxRetriesPromise ----
\* What an outbox owes its users across the waits between tries, the deadline, later puts of an id
\* and the platform's `waitUntil`, from packages/machine/README.md and the JSDoc of `outbox()`, with
\* no mechanism. What a try's answer does is OutboxPromise's.
EXTENDS Prelude

\* outbox(): "`waitUntil` is handed each send: a serverless platform then keeps the instance alive
\* until it ends." The work a put handed `waitUntil` is held while its send is out, the waits
\* between its tries too, and ends once the send ends.
KeptUntilEnd(held, result) == held <=> result = "out"

\* inOrder: "One send at a time, in put order. A failing one is tried again before the next goes."
\* A send waiting to be tried again is still the one at a time.
OneAtATime(sending) == Cardinality(sending) <= 1

\* outbox(): "With `id`, a put of an id whose send is still out (queued or trying) joins it: one
\* send." Each send starts once, however many puts joined it, waiting between its tries or not.
OneSendPerId(started) == \A a, b \in DOMAIN started : a < b => started[a] # started[b]

\* outbox(): "Once a send is done or given up, nothing of it is kept: a later put of its id is a
\* new send." Each put that joined no send has a send of its own (started, or waiting in line).
EachPutSends(puts, sends) == puts = sends

\* retry: "A `policy`: tries in all, the waits between them, their spread, and a deadline." A send
\* is tried no more times than its policy's tries.
TriesInAll(tries, attempts) == tries <= attempts

\* retry: "A `policy`: tries in all, the waits between them, their spread, and a deadline." A try
\* after a failed one goes out once the wait between them ended.
WaitsBeforeRetry(phase) == phase = "waiting"

\* outbox(): "Its signal aborts at the policy's deadline, as does the try out; no try starts after
\* it."
NoTryAfterDeadline(deadline_came) == ~deadline_came
====

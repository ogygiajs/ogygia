---- MODULE MailboxPromise ----
\* What a mailbox owes its handlers, from packages/machine/README.md, its JSDoc and AGENTS.md, with
\* no mechanism.
EXTENDS Prelude

\* "A mailbox runs one owner's events one at a time ... no two handlers see each other's half-done
\* step." / "A post during a turn runs after it, never inside it."
OneTurn(running) == Cardinality(running) <= 1

\* "in the order they came"
InOrderPosted(started, posted) == InOrderOf(started, posted)

\* "post(handler): Runs handler(turn) now when the box is idle ... else after what is ahead of it":
\* an idle box has nothing ahead.
NothingStuck(idle, queue) == idle => queue = <<>>

\* "Closing drops the queue. Queued events never run, every wait gives STALE at once."
SettledOnceClosed(closed, waiting) == closed => waiting = {}
DroppedNeverRuns(was_dropped, still_dropped) == was_dropped => still_dropped

\* post(handler): "else after what is ahead of it" / turn.wait(work): "then queues for a turn
\* again": a job joins the queue behind every job already in it, and the jobs left keep their order.
AfterWhatIsAhead(queue, next) == IsPrefix(SelectSeq(queue, LAMBDA x : x \in Range(next)), next)

\* post(handler): "else after what is ahead of it" / "A post during a turn runs after it" /
\* turn.wait(work): "Ends the turn while work settles, then queues for a turn again": a queued
\* handler, and one that waits, gets its turn, unless closing dropped it or made it STALE.
AsksATurn(asks, runs, dropped) == asks
GetsATurn(asks, runs, dropped) == runs \/ dropped
====

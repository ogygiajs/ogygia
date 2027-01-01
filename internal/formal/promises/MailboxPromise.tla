---- MODULE MailboxPromise ----
\* What a mailbox owes its handlers, from packages/machine/README.md and its JSDoc, with
\* no mechanism.
EXTENDS Prelude

\* "A mailbox runs one owner's events one at a time ... no two handlers see each other's half-done
\* step." / "A post during a turn runs after it, never inside it."
OneTurn(running) == Cardinality(running) <= 1

\* "in the order they came"
InOrderPosted(started, posted) == InOrderOf(started, posted)

\* post(handler): "Runs handler(turn) now when the box is idle ... else after what is ahead of it":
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
\* "Rejections throw back in the turn": a wait that rejects is heard as one that gives a value is.
AsksATurn(asks, runs, dropped) == asks
GetsATurn(asks, runs, dropped) == runs \/ dropped
\* post(handler): "A handler that throws when it runs at once throws to the poster; one that ran
\* later is reported (`machine_mailbox_handler_failed`)." / "A queued handler that throws is reported
\* ..., as an event listener's throw is, and the box goes on." (the box going on is NothingStuck)
ThrowHeard(threw, said) == threw => said \in {"poster", "reported"}

\* ask(handler): "what the handler gave back: its value, or `STALE` when it was dropped (or it gave
\* `STALE` ...)."
AskAnswered(dropped, done, answer) ==
    /\ dropped => answer = "stale"
    /\ done => answer = "value"

\* ask(handler): "`post`, and the handler's value: rejects with its error, `STALE` when it was
\* dropped."
AskRejects(failed, answer) == failed => answer = "error"

\* "One posted (not asked) that rejects later is an unhandled rejection, as a direct call's would
\* be."
RejectionHeard(failed, said) == failed => said = "unhandled"

\* "A wait from anyone else (a second wait of a handler already waiting, a timer it left behind after
\* it ended, `box.wait` from outside any turn) ends nobody's turn (#341)." / wait(work): "It ends
\* nobody's turn and takes none."
TakesNoTurn(its_step, turns_alone) == its_step => turns_alone
====


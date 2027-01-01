---- MODULE QueuePromise ----
\* What a queue owes its jobs, from packages/machine/README.md, with no mechanism.
EXTENDS Prelude

\* "at most max jobs hold a place at once"
AtMostMax(holding, max) == Cardinality(holding) <= max

\* "first come, first served": no job starts while one pushed before it still waits.
FirstComeFirstServed(waiting, started, pushed) ==
    \A w \in waiting, s \in started : Pos(pushed, w) > Pos(pushed, s)

\* "A place is handed on, never free in between. A release starts the next job in the same step."
\* / README: "a freed place taken out of turn; a waiter that waits forever". No place is free
\* while a job waits.
NoFreePlaceWhileWaiting(line, holding, max) == line # <<>> => Cardinality(holding) = max

\* stale(job): "Hears a job that will never start: its deadline came, it was cancelled, or the
\* owner closed."
StaysStale(was, now) == was = "stale" => now = "stale"

\* "A job still waiting at its deadline is stale and never starts; one whose deadline came is passed
\* over at a release even before the timer runs."
NeverStartsPastDeadline(waits_due, starts) == waits_due => ~starts

\* "A start that throws is reported (machine_queue_start_failed) and its place goes back; the jobs
\* after it still start." (its place going back, and the jobs after it starting, are
\* NoFreePlaceWhileWaiting): reported once, and only a start that threw.
ThrowReportedOnce(threw, said) == said = IF threw THEN 1 ELSE 0

\* "`cancel(job)` makes a waiting job `stale` at once; a started one is untouched.": a started job
\* leaves its place only by its own release.
LeavesOnlyByRelease(started, holds_or_released) == started => holds_or_released

\* owner: "Closing it makes every waiting job stale, and any pushed after."
NothingWaitsOnceClosed(closed, line) == closed => line = <<>>

\* "A wait never hangs." / README: queue() rules out "a waiter that waits forever": a waiting
\* job starts, or hears it never will (its deadline came, it was cancelled, or the owner closed).
Waits(st) == st = "waiting"
Served(st) == st \in {"started", "released", "threw", "stale"}

\* "A job still waiting at its deadline is stale and never starts": a job waiting with a deadline is
\* served by it, whether or not anything ahead of it ever releases.
WaitsWithDeadline(st, timed) == Waits(st) /\ timed
ServedByDeadline(st, timed) == Served(st)
====

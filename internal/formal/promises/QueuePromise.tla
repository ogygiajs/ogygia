---- MODULE QueuePromise ----
\* What a queue owes its jobs, from packages/machine/README.md and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* "at most max jobs hold a place at once"
AtMostMax(holding, max) == Cardinality(holding) <= max

\* "first come, first served": no job starts while one pushed before it still waits.
FirstComeFirstServed(waiting, started, pushed) ==
    \A w \in waiting, s \in started : Pos(pushed, w) > Pos(pushed, s)

\* "A place is handed on, never free in between. A release starts the next job in the same step."
\* / AGENTS.md: "a freed place taken out of turn; a waiter that waits forever". No place is free
\* while a job waits.
NoFreePlaceWhileWaiting(line, holding, max) == line # <<>> => Cardinality(holding) = max

\* stale(job): "Hears a job that will never start: its deadline came, it was cancelled, or the
\* owner closed."
StaysStale(was, now) == was = "stale" => now = "stale"

\* "A job still waiting at its deadline is stale and never starts; one whose deadline came is passed
\* over at a release even before the timer runs."
NeverStartsPastDeadline(was_due, was, now) == (was_due /\ was = "waiting") => now # "started"

\* owner: "Closing it makes every waiting job stale, and any pushed after."
NothingWaitsOnceClosed(closed, line) == closed => line = <<>>

\* "A wait never hangs." / AGENTS.md: queue() rules out "a waiter that waits forever": a waiting
\* job starts, or hears it never will (its deadline came, it was cancelled, or the owner closed).
Waits(st) == st = "waiting"
Served(st) == st \in {"started", "released", "stale"}

\* "A job still waiting at its deadline is stale and never starts": a job waiting with a deadline is
\* served by it, whether or not anything ahead of it ever releases.
WaitsWithDeadline(st, timed) == Waits(st) /\ timed
ServedByDeadline(st, timed) == Served(st)
====

---- MODULE MachinePromise ----
\* What a machine owes its users, from packages/machine/README.md and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* "A machine is in one state at a time, and each state lists where it can go next. Every move goes
\* through one place." / observe(): "hears every move of every machine". / trace(): "every move as
\* one short line". What an observer has heard is the moves so far, in the order they happened.
HeardInOrder(heard, moves) == IsPrefix(heard, moves)

\* Once nothing is running, an observer has heard every move.
HeardAll(heard, moves) == heard = moves

\* "Cleanups that run exactly once. A listener, a timer, an observer or a cleanup given to m.scope
\* belongs to the visit. Leaving lets go of it." / scope.defer(cleanup): "runs once when the
\* machine leaves".
AtMostOnce(runs) == runs <= 1
Once(runs) == runs = 1

\* go(to): "Moves along a step from wherever it is. `true` when it moved." A move answers: every
\* move made, and every move made inside it, returns. `moving` is the moves still in progress.
Returned(moving) == moving = <<>>

\* stop(): "Ends the machine: aborts its tasks, runs its cleanups, settles its waits, refuses every
\* move after."
NoMoveAfterStop(stopped, was, now) == stopped => now = was

\* move(from, to, data?): "Moves only if it is still in `from` (`false`, quietly, when something
\* else moved it first)."
MovesOnlyWhenIn(was, from, now) == now # was => was = from
====

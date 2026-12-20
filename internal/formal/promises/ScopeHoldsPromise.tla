---- MODULE ScopeHoldsPromise ----
\* What a scope owes its users for what it holds besides cleanups (listeners, timers) and for its
\* tasks, from packages/machine/README.md and the JSDoc of `Scope`, with no mechanism.
EXTENDS Prelude

\* "They are let go together, exactly once, when the owner ends." A listener or a timer is let go
\* at most once, whether by its early release or by the close.
ReleasedOnce(releases) == releases <= 1

\* The same line: once the owner ended (and its close returned), nothing it held is still held.
LetGo(closed, held) == closed => ~held

\* "A closed scope lets go of anything given to it at once: a cleanup runs, an observer
\* disconnects, a listener or timer is never set, a task is `STALE` without running."
NeverSet(set) == ~set

\* The same line, for a task.
StaleWithoutRunning(stale, ran) == stale /\ ~ran

\* `on(target, type, fn, opts?)`: "Returns its early release." Called while the listener or timer
\* is held, it lets go of it in that call.
ReleasedAtOnce(held) == ~held

\* `close()`: "Children first, then the signal, then the rest." A listener or timer the close lets
\* go of, it lets go of once the signal aborted.
SignalFirst(aborted) == aborted

\* `task(work)`: "`STALE` once the scope closed, even when the work never finishes." Once the close
\* returned, no task of the scope still waits.
StaleOnceClosed(closed, waiting) == closed => ~waiting

\* task(): "an answer only lands while its scope is open. A failure after the scope closed is
\* `STALE` too."
AnswersWhileOpen(closed) == ~closed

\* close(): "Throws what the cleanups (or the releases of what it holds) threw". What a close
\* throws, as it returns, is what each cleanup and each release it made threw.
ThrowsWhatThrew(thrown, threw) == thrown = threw

\* close(): "Throws what cleanups threw, after all ran." A close returns.
Returned(closing) == ~closing
====

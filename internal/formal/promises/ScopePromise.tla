---- MODULE ScopePromise ----
\* What a scope owes its users, from packages/machine/README.md, with no mechanism.
EXTENDS Prelude

\* "A scope is one owner for everything a piece of work holds ... They are let go together,
\* exactly once, when the owner ends."
RunsOnce(runs) == runs <= 1

\* "A closed scope lets go of anything given to it at once: a cleanup runs ... So code that runs
\* after its owner ended cannot leave anything behind." Once nothing runs, every cleanup of a
\* closed scope ran.
NothingLeft(closed, runs) == closed => runs = 1

\* The same line, in the step it is given: a cleanup given to a closed scope runs at once (even
\* while a child of that scope is still closing: it is given after the close began, so it is not
\* one of the scope's own cleanups that its children close before).
RunsAtOnce(runs) == runs = 1

\* child(): "Closes before its parent's own cleanups." / close(): "Children first, then the
\* signal, then the rest."
ChildClosedFirst(child_closed, child_holds) == child_closed /\ child_holds = 0

\* The module's JSDoc: "Closing it closes its children first (newest first)": as a close closes one
\* of its children, every newer one is closed.
NewerClosedFirst(newer_closed) == newer_closed

\* close(): "Children first, then the signal, then the rest." / The module's JSDoc: "Closing it
\* closes its children first (newest first), then aborts its `signal`, then lets go of what it holds
\* (listeners, timers) and runs its cleanups": a cleanup the close runs, it runs once the signal
\* aborted.
SignalBeforeRest(aborted) == aborted

\* close(): "Throws what the cleanups (or the releases of what it holds) threw (an AggregateError for
\* more than one), once all have run." / defer(): "One that throws does not stop the others:
\* `close()` throws once all have run." What the app's close throws, as it returns, is what every
\* cleanup run inside it threw, its children's and those of the closes its cleanups made among them.
ThrowsWhatThrew(thrown, threw) == thrown = threw

\* close(): "Throws what cleanups threw, after all ran." A close returns once all its cleanups ran,
\* and so does every close made inside it. `closing` is the closes still in progress.
AllRan(closing) == closing = <<>>

\* defer(cleanup): "Runs once on close, newest first." `held` is what the scope held as it closed,
\* oldest first; `ran` is every cleanup run so far, in the order they ran.
NewestFirst(held, ran) ==
    \A i, j \in DOMAIN held :
        (i < j /\ held[i] \in Range(ran) /\ held[j] \in Range(ran)) => Pos(ran, held[j]) < Pos(ran, held[i])
====

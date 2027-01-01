---- MODULE StagePromise ----
\* What a stage owes its owner and its app, from packages/machine/README.md and the JSDoc of
\* packages/machine/src/stage.ts, with no mechanism.
EXTENDS Prelude

Rev(s) == [i \in 1..Len(s) |-> s[Len(s) - i + 1]]

\* discard(): "Runs `step` unless the stage commits: when the owner closes first, the build fails or
\* gives `STALE`, or the commit throws. At once when that has already happened." Each one runs once.
RunsOnce(runs) == runs <= 1

\* The same line: a discard step of a stage that was discarded ran.
GivenBack(runs) == runs = 1

\* "A stage belongs to its owner's scope. When the owner closes before the commit, every
\* `discard` step runs": once the close returned, the stage is discarded and gave back each one.
\* The JSDoc's example says the same of any `STALE` from `ready`: "if ((await next.ready) ===
\* STALE) return; // the visit was left: everything built is discarded".
AllGivenBack(discarded, runs) == discarded /\ \A r \in runs : r = 1

\* "every `discard` step runs, newest first". `taken` is what the stage held as it was discarded,
\* oldest first; `ran` is every step run so far, in the order they ran.
NewestFirst(taken, ran) ==
    \A i, j \in DOMAIN taken :
        (i < j /\ taken[i] \in Range(ran) /\ taken[j] \in Range(ran))
            => Pos(ran, taken[j]) < Pos(ran, taken[i])

\* "After a commit, a `discard` step is dropped: the change is live." / "A commit that closes the
\* owner itself (switching the page in moves the navigation on) is still a commit: nothing it
\* switched in is discarded."
Dropped(runs) == runs = 0

\* "The commit is one synchronous step, refused until the build is ready, once the owner closed,
\* and after a first commit."
MayCommit(built, closed, committed_before) == built /\ ~closed /\ ~committed_before

\* "One that throws runs its `undo` steps, then the `discard` steps, and throws." / "A `commit`
\* that throws puts back what it already changed (its `undo` steps, newest first), then discards
\* what the build made": what ran from the commit on.
UndoThenDiscard(ran, undos, discards) == ran = Rev(undos) \o Rev(discards)

\* The same line: "and `commit()` throws its error".
Throws(answer) == answer = "threw"

\* commit's `undo`: "`undo` gives back a step already taken, should a later one throw": a commit
\* that returns puts nothing back.
NotUndone(runs) == runs = 0

\* "A `discard` or `undo` step that throws does not stop the others; it is said once
\* (`machine_stage_step_failed`)."
SaidOnce(said, threw) == said = threw

\* ready: "What the build made, once it is made; `STALE` when the owner closed first or the build
\* gave `STALE` (the stage is then discarded). Rejects with the build's error." README: "A wait (`task`, a mailbox's `turn.wait` /
\* `wait` / `ask`, a flights `run`, `stage().ready`) gives `STALE` when what it waited on is
\* `STALE`": a build that gives `STALE` makes `ready` `STALE`, the owner open or not.
ReadyAnswer(closed, built_stale, ready) ==
    IF closed \/ built_stale THEN ready = "stale" ELSE ready \in {"value", "rejected"}

\* The same line: once the build is made (or failed, or the owner closed), `ready` settles.
Settled(ready) == ready # "pending"

\* Staging's signal: "Aborts when the owner closes (or once the stage ended)."
Aborted(aborted, ended) == aborted = ended
====

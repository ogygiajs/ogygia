---- MODULE Stage ----
\* One stage on an owner (packages/machine/src/stage.ts: stage, Staging.discard, Stage.commit), its
\* build, its commit and the steps the app gives it. The build runs off to the side; it lands with
\* its value, gives `STALE` or throws (the app's work, which the stage waits on). The app may give a
\* discard step at any time it holds the stage's `Staging`: while the build runs, inside its commit,
\* or later. A commit() goes into the app's commit only while the stage is built and its owner open,
\* else it is refused; the app's commit gives undo steps, may close the owner or call commit()
\* again, and returns or throws. The owner's close marks the stage's life closed and aborts its
\* signal (what listens there is the app's code, which may call commit() or give a discard step),
\* then runs the life's cleanup, which discards a stage not yet committing. A discard takes the
\* discard steps the stage holds and runs them newest first; a step given once the stage is
\* discarded runs at once. A commit that throws runs its undo steps newest first, then discards.
\* Each step is a call into app code, which returns or throws; a throw is said and the rest still
\* run. `run` is the steps of a run still to call (the last first), `after` what the stage does once
\* they all ran, and `by` whose work the run is: the build's (it threw or gave `STALE`) or a call's.
EXTENDS Prelude, Planted

CONSTANTS MaxSteps

VARIABLES st, closed, build, ready, kind, held, undo, run, after, by, fn, inwin, win, ran,
          order, snap, mark, said, threw, answer, commits, aborted

vars == <<st, closed, build, ready, kind, held, undo, run, after, by, fn, inwin, win, ran,
          order, snap, mark, said, threw, answer, commits, aborted>>

P == INSTANCE StagePromise

Ids == 1..MaxSteps
Ended == st \in {"committed", "discarded"}
\* No step the stage runs is called: the app acts, at the top, inside its commit or where the
\* stage's signal aborts.
Idle == run = <<>> /\ after = "none"
\* Nothing of the stage's runs: the build's work may land.
Quiet == Idle /\ fn = "none" /\ ~win
\* The app's code it runs at: its commit (and not a close made there), or at the top.
InCommit == fn = "commit" /\ (~win \/ inwin)

Init ==
    /\ st = "building"
    /\ closed = FALSE
    /\ build = "running"
    /\ ready = "pending"
    /\ kind = <<>>
    /\ held = <<>>
    /\ undo = <<>>
    /\ run = <<>>
    /\ after = "none"
    /\ by = "none"
    /\ fn = "none"
    /\ inwin = FALSE
    /\ win = FALSE
    /\ ran = [d \in Ids |-> 0]
    /\ order = <<>>
    /\ snap = <<>>
    /\ mark = 0
    /\ said = 0
    /\ threw = 0
    /\ answer = "none"
    /\ commits = 0
    /\ aborted = FALSE

\* The stage is discarded: it takes the discard steps it holds, to run newest first, then `next`.
Discards(next) ==
    /\ st' = "discarded"
    /\ run' = IF Bug("discard_oldest_first") THEN P!Rev(held) ELSE held
    /\ snap' = held
    /\ held' = <<>>
    /\ after' = next

\* The owner closes: the stage's life is marked closed and its signal aborts; what listens there
\* runs (the window, `win`) before the life's cleanup. A stage that ended has left its owner.
AppCloses ==
    /\ Idle /\ ~win /\ ~closed
    /\ closed' = TRUE
    /\ aborted' = TRUE
    /\ win' = ~Ended
    /\ ready' = IF ready = "pending" /\ ~Bug("close_keeps_ready") THEN "stale" ELSE ready
    /\ UNCHANGED <<by, st, build, kind, held, undo, run, after, fn, inwin, ran, order, snap, mark,
                   said, threw, answer, commits>>

\* commit(): into the app's commit, or refused.
AppCommits ==
    /\ Idle
    /\ IF /\ st = "built" \/ (Bug("commit_unbuilt") /\ st = "building")
          /\ ~closed \/ Bug("commit_after_close")
       THEN /\ st' = "committing"
            /\ fn' = "commit"
            /\ inwin' = win
            /\ commits' = commits + 1
            /\ mark' = Len(order)
            /\ UNCHANGED answer
       ELSE /\ answer' = "false"
            /\ UNCHANGED <<st, fn, inwin, commits, mark>>
    /\ UNCHANGED <<by, closed, build, ready, kind, held, undo, run, after, win, ran, order, snap,
                   said, threw, aborted>>

\* The app gives a discard step: held; run at once once the stage is discarded; dropped once it
\* is committed.
AppGivesDiscard ==
    /\ Idle /\ Len(kind) < MaxSteps
    /\ kind' = Append(kind, "discard")
    /\ IF st = "discarded" /\ ~Bug("late_give_kept")
       THEN /\ run' = <<Len(kind) + 1>>
            /\ after' = "end"
            /\ by' = "call"
            /\ UNCHANGED held
       ELSE IF st = "committed"
       THEN UNCHANGED <<run, after, by, held>>
       ELSE /\ held' = Append(held, Len(kind) + 1)
            /\ UNCHANGED <<run, after, by>>
    /\ UNCHANGED <<st, closed, build, ready, undo, fn, inwin, win, ran, order, snap, mark, said,
                   threw, answer, commits, aborted>>

\* The app's commit gives an undo step.
AppGivesUndo ==
    /\ Idle /\ InCommit /\ Len(kind) < MaxSteps
    /\ kind' = Append(kind, "undo")
    /\ undo' = Append(undo, Len(kind) + 1)
    /\ UNCHANGED <<by, st, closed, build, ready, held, run, after, fn, inwin, win, ran, order, snap,
                   mark, said, threw, answer, commits, aborted>>

App ==
    \/ AppCloses
    \/ AppCommits
    \/ AppGivesDiscard
    \/ AppGivesUndo

\* The build's work lands: `ready` takes its value, and the stage is built, unless the owner
\* closed first.
BuildLands ==
    /\ Quiet /\ build = "running"
    /\ build' = "landed"
    /\ IF ready = "pending" /\ ~Bug("land_keeps_ready")
       THEN /\ ready' = "value"
            /\ st' = IF st = "building" THEN "built" ELSE st
       ELSE UNCHANGED <<ready, st>>
    /\ UNCHANGED <<by, closed, kind, held, undo, run, after, fn, inwin, win, ran, order, snap, mark,
                   said, threw, answer, commits, aborted>>

\* The build gives `STALE`: `ready` is `STALE` and the stage is discarded, as when it throws,
\* unless the owner closed first.
BuildStale ==
    /\ Quiet /\ build = "running"
    /\ build' = "stale"
    /\ IF ready = "pending"
       THEN /\ ready' = "stale"
            /\ IF Bug("stale_keeps_building")
               THEN UNCHANGED <<st, held, run, after, by, snap>>
               ELSE Discards("end") /\ by' = "build"
       ELSE UNCHANGED <<ready, st, held, run, after, by, snap>>
    /\ UNCHANGED <<closed, kind, undo, fn, inwin, win, ran, order, mark, said, threw, answer,
                   commits, aborted>>

\* The build throws: `ready` rejects and the stage is discarded, unless the owner closed first.
BuildThrows ==
    /\ Quiet /\ build = "running"
    /\ build' = "threw"
    /\ IF ready = "pending"
       THEN /\ ready' = "rejected"
            /\ Discards("end")
            /\ by' = "build"
       ELSE IF Bug("rerun_on_late_throw")
       THEN /\ run' = snap
            /\ after' = "end"
            /\ by' = "build"
            /\ UNCHANGED <<ready, st, held, snap>>
       ELSE UNCHANGED <<ready, st, held, run, after, by, snap>>
    /\ UNCHANGED <<closed, kind, undo, fn, inwin, win, ran, order, mark, said, threw, answer,
                   commits, aborted>>

\* The life's cleanup, once what listens to its signal returned: a stage not yet committing is
\* discarded.
CloseCleanup ==
    /\ win /\ Idle /\ (fn = "none" \/ ~inwin)
    /\ ~(Bug("close_hangs") /\ st = "built")
    /\ win' = FALSE
    /\ IF \/ st = "building"
          \/ st = "built" /\ ~Bug("close_skips_built")
          \/ st = "committing" /\ Bug("close_discards_committing")
       THEN Discards("end") /\ by' = "call"
       ELSE UNCHANGED <<st, run, snap, held, after, by>>
    /\ UNCHANGED <<closed, build, ready, kind, undo, fn, inwin, ran, order, mark, said, threw,
                   answer, commits, aborted>>

\* The app's commit returns: the stage is committed and drops what it holds.
CommitReturns ==
    /\ Idle /\ InCommit
    /\ fn' = "none"
    /\ inwin' = FALSE
    /\ st' = "committed"
    /\ run' = IF Bug("commit_runs_undo") THEN undo
              ELSE IF Bug("commit_runs_discards") THEN held
              ELSE <<>>
    /\ held' = <<>>
    /\ after' = "true"
    /\ by' = "call"
    /\ UNCHANGED <<closed, build, ready, kind, undo, win, ran, order, snap, mark, said, threw,
                   answer, commits, aborted>>

\* The app's commit throws: its undo steps run newest first, then the stage is discarded.
CommitThrows ==
    /\ Idle /\ InCommit
    /\ fn' = "none"
    /\ inwin' = FALSE
    /\ by' = "call"
    /\ IF Bug("discard_before_undo")
       THEN Discards("undo")
       ELSE /\ run' = IF Bug("undo_oldest_first") THEN P!Rev(undo) ELSE undo
            /\ after' = "discard"
            /\ UNCHANGED <<st, held, snap>>
    /\ UNCHANGED <<closed, build, ready, kind, undo, win, ran, order, mark, said, threw, answer,
                   commits, aborted>>

\* The next step of a run is called: the newest; it returns, or throws (said, and the rest still
\* run).
StepRuns(throws) ==
    /\ run # <<>>
    /\ ran' = [ran EXCEPT ![run[Len(run)]] = @ + 1]
    /\ order' = Append(order, run[Len(run)])
    /\ run' = IF throws /\ Bug("throw_stops_rest") THEN <<>> ELSE SubSeq(run, 1, Len(run) - 1)
    /\ threw' = IF throws THEN threw + 1 ELSE threw
    /\ said' = IF throws /\ ~Bug("step_throw_unsaid") THEN said + 1 ELSE said
    /\ UNCHANGED <<by, st, closed, build, ready, kind, held, undo, after, fn, inwin, win, snap,
                   mark, answer, commits, aborted>>

\* Every step of a run was called: the stage goes on with what follows. Its life closes (its
\* signal aborts) once it ended, and commit() answers.
RunEnds ==
    /\ run = <<>> /\ after # "none"
    /\ CASE after = "discard" ->
              /\ Discards("threw")
              /\ UNCHANGED <<by, aborted, answer>>
         [] after = "undo" ->
              /\ run' = undo
              /\ after' = "threw"
              /\ UNCHANGED <<st, held, snap, by, aborted, answer>>
         [] OTHER ->
              /\ after' = "none"
              /\ by' = "none"
              /\ aborted' = IF after = "true" /\ Bug("commit_keeps_life") THEN aborted ELSE TRUE
              /\ answer' = CASE after = "threw" /\ Bug("throw_returns_false") -> "false"
                             [] after = "threw" -> "threw"
                             [] after = "true" -> "true"
                             [] OTHER -> answer
              /\ UNCHANGED <<st, held, snap, run>>
    /\ UNCHANGED <<closed, build, ready, kind, undo, fn, inwin, win, ran, order, mark, said,
                   threw, commits>>

\* What the build is owed: its work lands or throws, `ready` settles, and the discard its throw
\* starts runs to its end. What a call into the stage is owed: the app's commit returns, the close
\* goes on to its cleanup, and each run it starts calls every step and goes on.
Owers == {"build", "call"}
Busy(o) ==
    IF o = "build" THEN build = "running" \/ ready = "pending" \/ by = "build"
    ELSE fn # "none" \/ win \/ by = "call"
Runs == (\E throws \in BOOLEAN : StepRuns(throws)) \/ RunEnds
OwedBy(o) ==
    IF o = "build" THEN BuildLands \/ BuildStale \/ BuildThrows \/ (by = "build" /\ Runs)
    ELSE CloseCleanup \/ CommitReturns \/ CommitThrows \/ (by = "call" /\ Runs)

Given(k) == {d \in DOMAIN kind : kind[d] = k}

RunsOnce == \A d \in Ids : P!RunsOnce(ran[d])

\* Once the stage is discarded and nothing of it runs, every discard step given ran.
AllGivenBack == (Quiet /\ st = "discarded") => \A d \in Given("discard") : P!GivenBack(ran[d])

\* The owner closed before any commit: once its close returned, the stage gave everything back.
ClosedFirst ==
    (Quiet /\ closed /\ commits = 0)
        => P!AllGivenBack(st = "discarded", {ran[d] : d \in Given("discard")})

NewestFirst == P!NewestFirst(snap, order)

Committed == st = "committed" => \A d \in Given("discard") : P!Dropped(ran[d])

CommitRefused ==
    [][commits' > commits => P!MayCommit(st = "built", closed, commits > 0)]_vars

\* What ran from the commit on, up to as many steps as its undo and discard: a discard step given
\* after it runs at once, later.
UndoThenDiscard ==
    (Quiet /\ answer = "threw" /\ commits > 0)
        => LET n == Len(undo) + Len(snap)
               upto == IF mark + n < Len(order) THEN mark + n ELSE Len(order)
           IN P!UndoThenDiscard(SubSeq(order, mark + 1, upto), undo, snap)

ThrowsOn == [][(after = "threw" /\ after' = "none") => P!Throws(answer')]_vars

NotUndone == st = "committed" => \A d \in Given("undo") : P!NotUndone(ran[d])

SaidOnce == P!SaidOnce(said, threw)

ReadyAnswers ==
    [][(ready = "pending" /\ ready' # "pending")
        => P!ReadyAnswer(closed', build' = "stale", ready')]_vars

\* Once `ready` is `STALE` and nothing of the stage runs, it gave back every discard step.
StaleGivesBack ==
    (Quiet /\ ready = "stale")
        => P!AllGivenBack(st = "discarded", {ran[d] : d \in Given("discard")})

SignalAborts == Quiet => P!Aborted(aborted, closed \/ Ended)

ReadySettles == ~P!Settled(ready) ~> P!Settled(ready)
====

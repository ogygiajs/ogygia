---- MODULE ScopeHolds ----
\* One scope and what it holds besides cleanups: listeners and timers (`Holds`, each given once,
\* oldest first), its tasks, and one cleanup of the app's, given as the scope is made
\* (packages/machine/src/scope.ts: hear, arm, early, Life.task, finish). Scope.tla settles how
\* closes nest and how cleanups run; this design settles what a close does with the rest.
\*
\* A close marks the scope closed at once, aborts its signal (each task still waiting settles
\* `STALE` there), lets the app's listener on the signal run, then takes what it still holds and
\* lets go of it in the order it came, then runs its cleanup. A release that throws is caught; the
\* close goes on and throws it with the rest once all ran. A listener or timer given to a closed
\* scope is never set; a task started on one is `STALE` and its work never runs. The early release
\* of what is held lets go of it at once; of what is let go already, it does nothing. A task's work
\* may close its own scope before it returns: the task is `STALE`.
\*
\* App code runs in the listener on the signal and in the cleanup: there it may call an early
\* release, give the scope a listener or a timer, start a task, close the scope again, or (the
\* cleanup) throw. A throw in the listener goes to the platform, not to the close, so it is left
\* out. The app's own steps take place while no close runs: a close runs to its end inside one call.
EXTENDS Prelude, Planted

CONSTANTS Holds, Tasks

None == <<"none", 0>>
\* What the cleanup's throw is named in what a close threw (a hold is named by its number).
Cleanup == 0

VARIABLES closed, aborted, phase, list, errs, hold, throwing, frees, task, worked, cleanup,
          threw, thrown, act

vars == <<closed, aborted, phase, list, errs, hold, throwing, frees, task, worked, cleanup,
          threw, thrown, act>>

P == INSTANCE ScopeHoldsPromise

Init ==
    /\ closed = FALSE
    /\ aborted = FALSE
    /\ phase = "none"
    /\ list = <<>>
    /\ errs = {}
    /\ hold = [h \in Holds |-> "none"]
    /\ throwing = [h \in Holds |-> FALSE]
    /\ frees = [h \in Holds |-> 0]
    /\ task = [t \in Tasks |-> "none"]
    /\ worked = [t \in Tasks |-> FALSE]
    /\ cleanup = "held"
    /\ threw = {}
    /\ thrown = {}
    /\ act = None

Given == {h \in Holds : hold[h] # "none"}
Started == {t \in Tasks : task[t] # "none"}
FreshHold == CHOOSE h \in Holds \ Given : \A g \in Holds \ Given : h <= g
FreshTask == CHOOSE t \in Tasks \ Started : \A u \in Tasks \ Started : t <= u

\* The phases of a close, in order: its signal, the app's listener on it, what it holds taken and
\* let go of, its cleanup, its return.
After(p) ==
    IF Bug("release_first")
    THEN CASE p = "take" -> "release" [] p = "release" -> "signal" [] p = "signal" -> "heard"
           [] OTHER -> "cleanup"
    ELSE CASE p = "signal" -> "heard" [] p = "heard" -> "take" [] p = "take" -> "release"
           [] OTHER -> "cleanup"
First == IF Bug("release_first") THEN "take" ELSE "signal"

\* What the scope holds, oldest first (holds are given in the order of their numbers).
Live == {h \in Holds : hold[h] = "live" \/ (Bug("release_twice") /\ hold[h] = "early")}
RECURSIVE Ascending(_)
Ascending(s) ==
    IF s = {} THEN <<>>
    ELSE LET m == CHOOSE x \in s : \A y \in s : x <= y IN <<m>> \o Ascending(s \ {m})

\* A close starts: marked closed at once.
Opens ==
    /\ closed' = TRUE
    /\ phase' = First
    /\ threw' = {}
    /\ thrown' = {}

\* Hold h's early release is called: it lets go of h when h is held, else does nothing.
Release(h) ==
    /\ act' = <<"release", h>>
    /\ IF hold[h] = "live" /\ ~Bug("release_late")
       THEN /\ hold' = [hold EXCEPT ![h] = "early"]
            /\ frees' = [frees EXCEPT ![h] = @ + 1]
       ELSE UNCHANGED <<hold, frees>>

\* The scope is given the next listener or timer: set while it is open, never set once closed.
Give(th) ==
    /\ Given # Holds
    /\ act' = <<"give", FreshHold>>
    /\ IF closed /\ ~Bug("set_after_close")
       THEN /\ hold' = [hold EXCEPT ![FreshHold] = "unset"]
            /\ UNCHANGED throwing
       ELSE /\ hold' = [hold EXCEPT ![FreshHold] = "live"]
            /\ throwing' = [throwing EXCEPT ![FreshHold] = th /\ ~closed]
    /\ UNCHANGED frees

\* A task started on a closed scope: `STALE`, and its work never runs.
StartsClosed ==
    /\ Started # Tasks
    /\ act' = <<"task", FreshTask>>
    /\ task' = [task EXCEPT ![FreshTask] = "stale"]
    /\ worked' = [worked EXCEPT ![FreshTask] = Bug("task_runs_closed")]

AppGives ==
    /\ phase = "none"
    /\ \E th \in BOOLEAN : Give(th)
    /\ UNCHANGED <<closed, aborted, phase, list, errs, task, worked, cleanup, threw, thrown>>

AppReleases ==
    /\ phase = "none"
    /\ \E h \in Given : Release(h)
    /\ UNCHANGED <<closed, aborted, phase, list, errs, throwing, task, worked, cleanup, threw, thrown>>

\* The app starts a task. On an open scope its work runs, and may close the scope before it
\* returns (the close runs inside the work, and the task is `STALE` once the work returned).
AppStarts ==
    /\ phase = "none"
    /\ IF closed
       THEN /\ StartsClosed
            /\ UNCHANGED <<closed, phase, threw, thrown>>
       ELSE /\ Started # Tasks
            /\ task' = [task EXCEPT ![FreshTask] = "waiting"]
            /\ worked' = [worked EXCEPT ![FreshTask] = TRUE]
            /\ \/ act' = <<"task", FreshTask>> /\ UNCHANGED <<closed, phase, threw, thrown>>
               \/ act' = <<"task_closes", FreshTask>> /\ Opens
    /\ UNCHANGED <<aborted, list, errs, hold, throwing, frees, cleanup>>

\* A task's work lands, with an answer or a failure. Its scope is open (else the task settled
\* `STALE` already): it settles with what landed, or `STALE` when the signal aborted.
AppLands ==
    /\ phase = "none"
    /\ \E t \in Tasks, ok \in BOOLEAN :
        /\ task[t] = "waiting"
        /\ act' = <<IF ok THEN "lands" ELSE "fails", t>>
        /\ task' = [task EXCEPT ![t] =
               IF aborted /\ ~Bug("answer_after_close") THEN "stale"
               ELSE IF ok THEN "answered" ELSE "failed"]
    /\ UNCHANGED <<closed, aborted, phase, list, errs, hold, throwing, frees, worked, cleanup,
                   threw, thrown>>

AppCloses ==
    /\ phase = "none"
    /\ act' = <<"close", 0>>
    /\ IF closed THEN UNCHANGED <<closed, phase, threw, thrown>> ELSE Opens
    /\ UNCHANGED <<aborted, list, errs, hold, throwing, frees, task, worked, cleanup>>

\* App code inside a close (the listener on the signal, or the cleanup) does `a`, then the close
\* goes on to `next`.
Inside(next) ==
    /\ phase' = next
    /\ \/ act' = <<"nothing", 0>>
          /\ UNCHANGED <<hold, throwing, frees, task, worked>>
       \/ \E h \in Given : Release(h) /\ UNCHANGED <<throwing, task, worked>>
       \/ Give(FALSE) /\ UNCHANGED <<task, worked>>
       \/ StartsClosed /\ UNCHANGED <<hold, throwing, frees>>
       \/ act' = <<"close", 0>>
          /\ UNCHANGED <<hold, throwing, frees, task, worked>>

\* The close aborts the signal: each task still waiting settles `STALE`.
Aborts ==
    /\ phase = "signal"
    /\ aborted' = TRUE
    /\ task' = [t \in Tasks |->
           IF task[t] = "waiting" /\ ~Bug("task_hangs") /\ ~Bug("answer_after_close")
           THEN "stale" ELSE task[t]]
    /\ phase' = After("signal")
    /\ act' = None
    /\ UNCHANGED <<closed, list, errs, hold, throwing, frees, worked, cleanup, threw, thrown>>

\* The app's listener on the signal runs.
SignalHeard ==
    /\ phase = "heard"
    /\ Inside(After("heard"))
    /\ UNCHANGED <<closed, aborted, list, errs, cleanup, threw, thrown>>

\* The close takes what the scope still holds.
Takes ==
    /\ phase = "take"
    /\ list' = Ascending(Live)
    /\ phase' = After("take")
    /\ act' = None
    /\ UNCHANGED <<closed, aborted, errs, hold, throwing, frees, task, worked, cleanup, threw, thrown>>

\* The close lets go of the oldest it took. A release that throws is caught, and the close goes
\* on.
Releases ==
    /\ phase = "release" /\ list # <<>>
    /\ LET h == Head(list) IN
        IF throwing[h] /\ Bug("release_spins")
        THEN /\ phase' = "take"
             /\ list' = <<>>
             /\ errs' = errs \cup {h}
             /\ threw' = threw \cup {h}
             /\ UNCHANGED <<hold, frees>>
        ELSE /\ hold' = [hold EXCEPT ![h] = "freed"]
             /\ frees' = [frees EXCEPT ![h] = @ + 1]
             /\ list' = IF throwing[h] /\ Bug("throw_stops_rest") THEN <<>> ELSE Tail(list)
             /\ errs' = IF throwing[h] /\ ~Bug("release_throw_lost") THEN errs \cup {h} ELSE errs
             /\ threw' = IF throwing[h] THEN threw \cup {h} ELSE threw
             /\ UNCHANGED phase
    /\ act' = None
    /\ UNCHANGED <<closed, aborted, throwing, task, worked, cleanup, thrown>>

Released ==
    /\ phase = "release" /\ list = <<>>
    /\ phase' = After("release")
    /\ act' = None
    /\ UNCHANGED <<closed, aborted, list, errs, hold, throwing, frees, task, worked, cleanup,
                   threw, thrown>>

\* The close runs the cleanup, which may throw.
CleanupRuns ==
    /\ phase = "cleanup"
    /\ cleanup' = "ran"
    /\ \/ Inside("return") /\ UNCHANGED <<errs, threw>>
       \/ act' = <<"throw", 0>>
          /\ phase' = "return"
          /\ errs' = errs \cup {Cleanup}
          /\ threw' = threw \cup {Cleanup}
          /\ UNCHANGED <<hold, throwing, frees, task, worked>>
    /\ UNCHANGED <<closed, aborted, list, thrown>>

\* The close returns, throwing what it caught.
Returns ==
    /\ phase = "return"
    /\ phase' = "none"
    /\ thrown' = errs
    /\ errs' = {}
    /\ act' = None
    /\ UNCHANGED <<closed, aborted, list, hold, throwing, frees, task, worked, cleanup, threw>>

App ==
    \/ AppGives
    \/ AppReleases
    \/ AppStarts
    \/ AppLands
    \/ AppCloses

\* What a close in progress is owed: its own steps, and the app code it calls returning.
Owers == {"close"}
Busy(o) == phase # "none"
OwedBy(o) ==
    \/ Aborts
    \/ SignalHeard
    \/ Takes
    \/ Releases
    \/ Released
    \/ CleanupRuns
    \/ Returns

RunsOnce == \A h \in Holds : P!ReleasedOnce(frees[h])

LetGo == phase = "none" => \A h \in Holds : P!LetGo(closed, hold[h] = "live")

NeverSet == [][\A h \in Holds :
    (hold[h] = "none" /\ hold'[h] # "none" /\ closed) => P!NeverSet(hold'[h] = "live")]_vars

StaleWithoutRunning == [][\A t \in Tasks :
    (task[t] = "none" /\ task'[t] # "none" /\ closed)
        => P!StaleWithoutRunning(task'[t] = "stale", worked'[t])]_vars

ReleasedAtOnce == [][\A h \in Holds :
    (act' = <<"release", h>> /\ hold[h] = "live") => P!ReleasedAtOnce(hold'[h] = "live")]_vars

SignalFirst == [][\A h \in Holds :
    (hold[h] = "live" /\ hold'[h] = "freed") => P!SignalFirst(aborted)]_vars

StaleOnceClosed == phase = "none" => \A t \in Tasks : P!StaleOnceClosed(closed, task[t] = "waiting")

AnswersWhileOpen == [][\A t \in Tasks :
    (task[t] = "waiting" /\ task'[t] \in {"answered", "failed"}) => P!AnswersWhileOpen(closed)]_vars

ThrowsWhatThrew == [][(phase # "none" /\ phase' = "none") => P!ThrowsWhatThrew(thrown', threw')]_vars

ClosesReturn == ~P!Returned(phase # "none") ~> P!Returned(phase # "none")
====

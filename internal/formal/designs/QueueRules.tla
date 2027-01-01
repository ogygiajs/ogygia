---- MODULE QueueRules ----
\* A queue whose line has more rules than "first come", with the kinds of rules the page's downloads
\* use (packages/machine/src/queue.ts, the pass line; packages/core/src/runtime/load-scheduler.ts),
\* in a smaller shape: a `priority` of two values, a `ready`, one window of WMax over the jobs it
\* holds, beside Max places, and a budget of `ms: 0` with `defer`. The downloads set no `max` and
\* use two windows, a job in both; this design has a `max` and one window, so it is not their whole
\* line (internal/notes/FORMAL.md, "What the models do not say yet"). Jobs are pushed in their
\* order (1, then 2, ...), each of one kind, said at its push: plain, of the higher priority (`hi`),
\* not ready until the app says so (`late`), held by the window (`win`), or one whose `ready` throws
\* the first time a pass reads it (`rule`). The app may raise a plain job's priority (`raised`),
\* make a late one ready, or `recheck()`; each of these drains.
\*
\* A drain begins with a yield: a push, a release or a recheck of an idle drain calls the yield, and
\* the resume it hands back comes later (`left` resumes to come). A resume posts the steps for the
\* other free places (up to the jobs waiting), then runs a pass: the waiting jobs by priority, ties
\* in the order pushed; a job not ready, or whose window is full, is passed over; the first that can
\* start starts. Its `start` is app code, a call of its own (`starting`): it may push, cancel a
\* waiting job, or release its own place (`startfree`), and then it returns or throws (reported, its
\* place goes back). Then the drain yields again while jobs wait, or ends. A `ready` that throws ends
\* the drain (`ended`, until the next push, release or recheck), and throws to the resume. A yield
\* may throw, at most MaxYieldThrows times: it is reported, and a throw where no resume is to come
\* runs the resume at once (`sync`: the next step is that resume); a step posted with it is lost.
EXTENDS Prelude, Planted

CONSTANTS Jobs, Max, WMax, MaxYieldThrows

VARIABLES st, kind, pushed, holding, wc, drain, left, sync, ythrown, ysaid, said, ended, closed

vars == <<st, kind, pushed, holding, wc, drain, left, sync, ythrown, ysaid, said, ended, closed>>

P == INSTANCE QueuePromise
R == INSTANCE QueueRulesPromise

Kinds == {"plain", "hi", "late", "win", "rule"}

Holders == {j \in Jobs : st[j] \in {"starting", "started"}}
Working == {j \in Jobs : st[j] \in {"starting", "startfree", "started"}}
Starting == {j \in Jobs : st[j] \in {"starting", "startfree"}}
InStart == Starting # {}
Waiting == {j \in Jobs : st[j] = "waiting"}

Init ==
    /\ st = [j \in Jobs |-> "new"]
    /\ kind = [j \in Jobs |-> "plain"]
    /\ pushed = <<>>
    /\ holding = 0
    /\ wc = 0
    /\ drain = "idle"
    /\ left = 0
    /\ sync = FALSE
    /\ ythrown = 0
    /\ ysaid = 0
    /\ said = [j \in Jobs |-> 0]
    /\ ended = FALSE
    /\ closed = FALSE

Min2(a, b) == IF a < b THEN a ELSE b
Max2(a, b) == IF a < b THEN b ELSE a

\* What a yield may do: throw, while fewer than MaxYieldThrows have.
YieldThrows == IF ythrown < MaxYieldThrows THEN {0, 1} ELSE {0}

\* A pass over the waiting jobs, with places `h` held and `w` in the window: the first job in order
\* that can start starts, or the first whose `ready` throws ends the drain; none, and the drain ends.
Pass(stv, h, w, kd) ==
    LET Rank(j) == IF (IF Bug("prio_read_at_push") THEN kd[j] = "hi" ELSE kd[j] \in {"hi", "raised"})
                   THEN 1 ELSE 0
        Before(a, b) ==
            CASE Bug("prio_ignored") -> a < b
              [] Rank(a) # Rank(b) -> Rank(a) > Rank(b)
              [] Bug("ties_reversed") -> a > b
              [] OTHER -> a < b
        Ready(j) == kd[j] # "late" \/ Bug("not_ready_starts")
        Room(j) == kd[j] # "win" \/ w < WMax \/ Bug("window_ignored")
        Free == h < Max \/ Bug("max_ignored")
        Line == {j \in Jobs : stv[j] = "waiting" \/ (stv[j] = "stale" /\ Bug("cancelled_starts"))}
        Reached == {j \in Line : kd[j] = "rule" \/ (Ready(j) /\ Room(j))}
        Cands == IF Bug("not_ready_blocks")
                 THEN {j \in Reached : ~\E k \in Line : kd[k] = "late" /\ Before(k, j)}
                 ELSE Reached
        j == CHOOSE x \in Cands : \A y \in Cands \ {x} : Before(x, y)
    IN CASE ~Free \/ Cands = {} ->
              [st |-> stv, h |-> h, w |-> w, kd |-> kd, drain |-> "idle", ended |-> FALSE]
         [] kd[j] = "rule" ->
              [st |-> stv, h |-> h, w |-> w, kd |-> [kd EXCEPT ![j] = "plain"],
               drain |-> IF Bug("rule_throw_stalls") THEN "running" ELSE "idle", ended |-> TRUE]
         [] OTHER ->
              [st |-> [stv EXCEPT ![j] = "starting"], h |-> h + 1,
               w |-> IF kd[j] = "win" THEN w + 1 ELSE w, kd |-> kd, drain |-> "running",
               ended |-> FALSE]

Apply(r) ==
    /\ st' = r.st /\ holding' = r.h /\ wc' = r.w /\ kind' = r.kd
    /\ drain' = r.drain /\ ended' = r.ended

\* The yield is called, unless a resume is still to come: it hands back a resume for later, or
\* throws (reported) and the resume runs next.
HandBack ==
    IF left = 0
    THEN \E t \in YieldThrows :
            /\ left' = IF t = 1 /\ Bug("yield_throw_stalls") THEN 0 ELSE 1
            /\ sync' = (t = 1 /\ ~Bug("yield_throw_stalls"))
            /\ ythrown' = ythrown + t
            /\ ysaid' = IF t = 1 /\ ~Bug("yield_throw_quiet") THEN ysaid + 1 ELSE ysaid
    ELSE UNCHANGED <<left, sync, ythrown, ysaid>>

\* The queue drains (a push, a release, a recheck) with places `h` held, `w` in the window and kinds
\* `kd`: an idle drain with jobs waiting begins with a yield.
Drains(stv, h, w, kd) ==
    IF drain = "idle" /\ (\E j \in Jobs : stv[j] = "waiting") /\ ~closed
    THEN IF Bug("defer_ignored")
         THEN Apply(Pass(stv, h, w, kd)) /\ UNCHANGED <<left, sync, ythrown, ysaid>>
         ELSE /\ st' = stv /\ holding' = h /\ wc' = w /\ kind' = kd
              /\ drain' = "yielding" /\ ended' = FALSE
              /\ HandBack
    ELSE /\ st' = stv /\ holding' = h /\ wc' = w /\ kind' = kd /\ ended' = FALSE
         /\ UNCHANGED <<drain, left, sync, ythrown, ysaid>>

\* Job j is pushed, in its turn, of a kind: stale once closed; inside a start it waits for the drain
\* that runs; else the queue drains.
Pushes(j) ==
    /\ st[j] = "new" /\ \A k \in Jobs : k < j => st[k] # "new"
    /\ ~sync
    /\ pushed' = Append(pushed, j)
    /\ IF closed
       THEN /\ st' = [st EXCEPT ![j] = "stale"]
            /\ UNCHANGED <<kind, holding, wc, drain, left, sync, ythrown, ysaid, ended>>
       ELSE \E kd \in Kinds :
         LET kinds == [kind EXCEPT ![j] = kd] IN
         CASE InStart ->
                IF Bug("pushed_in_start_starts")
                THEN /\ Apply(Pass([st EXCEPT ![j] = "waiting"], holding, wc, kinds))
                     /\ UNCHANGED <<left, sync, ythrown, ysaid>>
                ELSE /\ st' = [st EXCEPT ![j] = "waiting"] /\ kind' = kinds
                     /\ UNCHANGED <<holding, wc, drain, left, sync, ythrown, ysaid, ended>>
           [] OTHER ->
                Drains([st EXCEPT ![j] = "waiting"], holding, wc, kinds)
    /\ UNCHANGED <<said, closed>>

\* The yield's resume comes. A drain no longer yielding, or closed, does nothing more; else the step
\* posts the steps for the other free places and runs a pass.
Resumes ==
    /\ left > 0 /\ ~InStart
    /\ LET l == left - 1 IN
       IF drain # "yielding" \/ closed
       THEN /\ left' = l /\ sync' = FALSE
            /\ drain' = IF drain = "yielding" THEN "idle" ELSE drain
            /\ UNCHANGED <<st, kind, pushed, holding, wc, ythrown, ysaid, said, ended, closed>>
       ELSE LET n == Min2(Cardinality(Waiting), Max - holding) - l
                posts == IF Bug("posts_none") THEN 0 ELSE Max2(n - 1, 0)
            IN \E y \in YieldThrows :
                 LET t == IF posts > 0 THEN y ELSE 0 IN
                 /\ left' = l + posts - t
                 /\ sync' = FALSE
                 /\ ythrown' = ythrown + t
                 /\ ysaid' = IF t = 1 /\ ~Bug("yield_throw_quiet") THEN ysaid + 1 ELSE ysaid
                 /\ Apply(Pass(st, holding, wc, kind))
                 /\ UNCHANGED <<pushed, said, closed>>

\* Job j's start, a call of the app's, releases its own place.
StartReleases(j) ==
    /\ st[j] = "starting" /\ ~sync
    /\ st' = [st EXCEPT ![j] = "startfree"]
    /\ holding' = holding - 1
    /\ wc' = IF kind[j] = "win" THEN wc - 1 ELSE wc
    /\ UNCHANGED <<kind, pushed, drain, left, sync, ythrown, ysaid, said, ended, closed>>

\* After a start, the drain yields while jobs wait, or ends.
GoesOn(stv, h, w) ==
    IF Bug("no_yield")
    THEN Apply(Pass(stv, h, w, kind)) /\ UNCHANGED <<left, sync, ythrown, ysaid>>
    ELSE /\ st' = stv /\ holding' = h /\ wc' = w /\ UNCHANGED <<kind, ended>>
         /\ IF Waiting # {}
            THEN drain' = "yielding" /\ HandBack
            ELSE drain' = "idle" /\ UNCHANGED <<left, sync, ythrown, ysaid>>

\* Job j's start returns.
StartReturns(j) ==
    /\ st[j] \in {"starting", "startfree"}
    /\ GoesOn([st EXCEPT ![j] = IF st[j] = "startfree" THEN "released" ELSE "started"], holding, wc)
    /\ UNCHANGED <<pushed, said, closed>>

\* Job j's start throws: reported, and its place goes back.
StartThrows(j) ==
    /\ st[j] \in {"starting", "startfree"}
    /\ said' = IF Bug("start_throw_quiet") THEN said ELSE [said EXCEPT ![j] = @ + 1]
    /\ LET back == (st[j] = "starting" /\ ~Bug("throw_keeps_place")) \/
                   (st[j] = "startfree" /\ Bug("throw_gives_back_twice"))
           wback == (st[j] = "starting" /\ ~Bug("throw_keeps_window")) \/
                    (st[j] = "startfree" /\ Bug("throw_gives_back_twice"))
           stv == [st EXCEPT ![j] = "threw"]
           h == IF back THEN holding - 1 ELSE holding
           w == IF wback /\ kind[j] = "win" THEN wc - 1 ELSE wc
       IN IF Bug("start_throw_stalls")
          THEN /\ st' = stv /\ holding' = h /\ wc' = w
               /\ UNCHANGED <<kind, drain, left, sync, ythrown, ysaid, ended>>
          ELSE GoesOn(stv, h, w)
    /\ UNCHANGED <<pushed, closed>>

\* Started job j's work ends: it releases its place, and the queue drains.
Releases(j) ==
    /\ st[j] = "started" /\ ~InStart /\ ~sync
    /\ Drains([st EXCEPT ![j] = "released"], holding - 1,
              IF kind[j] = "win" THEN wc - 1 ELSE wc, kind)
    /\ UNCHANGED <<pushed, said, closed>>

\* A waiting job is cancelled: stale at once.
Cancelled(j) ==
    /\ st[j] = "waiting" /\ InStart
    /\ st' = [st EXCEPT ![j] = "stale"]
    /\ UNCHANGED <<kind, pushed, holding, wc, drain, left, sync, ythrown, ysaid, said, ended, closed>>

\* The app rechecks after a rule threw (a recheck where nothing a pass reads changed starts nothing).
Rechecks ==
    /\ ~sync /\ ~InStart /\ ended
    /\ Drains(st, holding, wc, kind)
    /\ UNCHANGED <<pushed, said, closed>>

\* A late job is ready now, and the app rechecks.
MadeReady(j) ==
    /\ st[j] = "waiting" /\ kind[j] = "late" /\ ~sync /\ ~InStart
    /\ Drains(st, holding, wc, [kind EXCEPT ![j] = "plain"])
    /\ UNCHANGED <<pushed, said, closed>>

\* A plain job's priority is raised, and the app rechecks.
Raised(j) ==
    /\ st[j] = "waiting" /\ kind[j] = "plain" /\ ~sync /\ ~InStart
    /\ Drains(st, holding, wc, [kind EXCEPT ![j] = "raised"])
    /\ UNCHANGED <<pushed, said, closed>>

OwnerCloses ==
    /\ ~closed /\ ~sync /\ ~InStart
    /\ closed' = TRUE
    /\ st' = [j \in Jobs |-> IF st[j] = "waiting" THEN "stale" ELSE st[j]]
    /\ UNCHANGED <<kind, pushed, holding, wc, drain, left, sync, ythrown, ysaid, said, ended>>

App ==
    \/ \E j \in Jobs : Pushes(j)
    \/ \E j \in Jobs : StartReleases(j)
    \/ \E j \in Jobs : Cancelled(j)
    \/ \E j \in Jobs : MadeReady(j)
    \/ \E j \in Jobs : Raised(j)
    \/ Rechecks
    \/ OwnerCloses

\* What is owed: the drain's resumes (0), and each job's (j) start returning and its work ending.
\* The drain is busy while a resume is to come, while a start runs inside it, and while a holder's
\* release will drain it again for jobs that wait. A job is busy while its start runs or it holds
\* its place, and while it waits ready, unless a rule ended the drain and nothing holds a place to
\* drain it again.
Owers == {0} \cup Jobs
Stalled == ended /\ Working = {}
Busy(o) ==
    IF o = 0 THEN left > 0 \/ sync \/ drain = "running" \/ (Working # {} /\ Waiting # {} /\ ~closed)
    ELSE st[o] \in {"starting", "startfree", "started"} \/
         (st[o] = "waiting" /\ kind[o] # "late" /\ ~Stalled)
OwedBy(o) ==
    IF o = 0 THEN Resumes ELSE StartReturns(o) \/ StartThrows(o) \/ Releases(o)

NewlyStarting == {j \in Jobs : st[j] \notin {"starting", "startfree"} /\ st'[j] \in {"starting", "startfree"}}
Rank(j) == IF kind[j] \in {"hi", "raised"} THEN 1 ELSE 0
WindowHeld == Cardinality({j \in Holders : kind[j] = "win"})
CanStart(k) == kind[k] # "late" /\ (kind[k] # "win" \/ WindowHeld < WMax)

AtMostMax == P!AtMostMax(Holders, Max)
HoldingCounted == R!HoldingCounted(holding, Cardinality(Holders))
WithinWindow == R!WithinWindow(WindowHeld, WMax)
WindowCounted == R!WindowCounted(wc, WindowHeld)
ThrowReported == \A j \in Jobs : P!ThrowReportedOnce(st[j] = "threw", said[j])
YieldThrowReported == R!YieldThrowReported(ythrown, ysaid)
DrainGoesOn == R!DrainGoesOn(drain = "yielding", left > 0)

\* Bookkeeping of this model, no promise: a drain is `running` only inside a job's start.
RunningInStart == drain = "running" => InStart

HigherFirst ==
    [][\A j \in NewlyStarting, k \in Jobs :
         (st[k] = "waiting" /\ st'[k] = "waiting" /\ CanStart(k)) =>
             ~R!Ahead(Rank(k), Rank(j), Pos(pushed, k) < Pos(pushed, j))]_vars
DrainsAgain ==
    [][R!DrainsAgain(ended, ~ended', Waiting' # {} /\ ~closed, drain' = "yielding")]_vars
NotReadyPassedOver == [][\A j \in NewlyStarting : R!PassedOver(TRUE, kind[j] # "late")]_vars
StepPerStart == [][R!StepPerStart(InStart, Cardinality(NewlyStarting))]_vars
DeferredStart ==
    [][R!DeferredStart(\E j \in Jobs : st[j] = "new" /\ st'[j] # "new", Cardinality(NewlyStarting))]_vars
PostsOtherPlaces ==
    [][(drain = "yielding" /\ ~closed /\ drain' # "yielding") =>
         R!PostsOtherPlaces(left' + ythrown' - ythrown, Cardinality(Waiting), Max - holding)]_vars
StaleNeverStarts == [][\A j \in Jobs : P!StaysStale(st[j], st'[j])]_vars

BehindPassedOver(j) ==
    \E k \in Jobs : st[k] = "waiting" /\ kind[k] = "late" /\
        R!Ahead(Rank(k), Rank(j), Pos(pushed, k) < Pos(pushed, j))

WaiterServed ==
    \A j \in Jobs :
        R!WaitsBehind(st[j], kind[j] # "late", BehindPassedOver(j), ended) ~>
            R!WaitsNoMore(st[j], kind[j] # "late", BehindPassedOver(j), ended)
====

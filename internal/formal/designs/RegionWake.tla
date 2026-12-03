---- MODULE RegionWake ----
\* Region elements and their island's wake (packages/core/src/runtime/core.ts: connectedCallback,
\* #connect, #hydrate, disconnectedCallback, #teardown; hydrate-core.ts wake_island and
\* hydrate_island; schedule.ts hydrate_turn). Each region moves its own region-life and wake
\* machines, read from their generated modules, so an arrow the code drops or adds reaches this
\* design.
\*
\* The app puts a region on the page, takes it off (a teardown check is queued, a microtask), moves
\* it (off and back on before that check runs), fires its schedule (or a visitor touches it), and
\* navigates away (every region off at once). A wake loads its code: the network's step, and then
\* the module's own top-level code runs (app code: it may do anything, and it returns or throws). It
\* waits for its turn (the drain's step), then mounts: the component's own code runs (app code
\* again), and a component that throws is run again, up to three times in all (hydration's strict
\* attempt, its recovering attempt, and Svelte's own client render when that one throws too). Once
\* it returned on the page, its effects run (`$effect`, `onMount`: app code again), and the wake
\* settles.
\*
\* The event loop: the app's steps run in a task, or inside app code the runtime called (`call`).
\* What the runtime does once that code returns runs in microtasks, in the order it was queued: a
\* mounted component's effects first (Svelte queued their run as hydrating began, before the
\* component's own code queued anything: `EffectsRun`), then the teardown checks (`Checkpoint`),
\* then a wake that fired asks for its code (`Asks`), the module's answer is taken (`Takes`), the
\* wake settles (`Settles`) and a failure is said (`Says`). No task (a load, a turn, the app at the
\* top of a task) starts until they all ran.
\*
\* A teardown makes what its lifetime had in flight STALE, never gone: a load out lands later
\* (`late`), its module's code runs, and its answer mounts nothing.
EXTENDS Prelude, Planted

CONSTANTS Regions, MaxVisits, MaxLeaves

Visits == 1..MaxVisits

Life == INSTANCE Machine_core_region_machines_region_life WITH state <- "detached", stopped <- FALSE
Wake == INSTANCE Machine_core_region_machines_wake WITH state <- "cold", stopped <- FALSE

VARIABLES dom, left, checks, life, visit, wake, run, run_of, late, call, app, app_of, fx, ends,
          mounts, broke, owed_say, said

vars == <<dom, left, checks, life, visit, wake, run, run_of, late, call, app, app_of, fx, ends,
          mounts, broke, owed_say, said>>

P == INSTANCE RegionPromise

LifeMay(r, to) == to \in Life!Steps[life[r]]
WakeMay(r, to) == to \in Wake!Steps[wake[r]]

\* No app code is running. `n` is a component's attempt (1 to 3, one more after each throw); a
\* module's code runs with `n` 1 for its lifetime's own load, and 0 for a load that lands STALE.
NoCall == [kind |-> "none", r |-> "none", v |-> 0, n |-> 0]
Called(kind, r, v, n) == [kind |-> kind, r |-> r, v |-> v, n |-> n]

\* Microtasks the runtime queued: a teardown check, a module's answer to take, effects to run, a
\* wake to settle, a failure to say.
Pending == \E q \in Regions :
    \/ checks[q] > 0
    \/ run[q] \in {"asking", "landed", "broke", "returned", "threw"}
    \/ fx[q]
    \/ owed_say[q] # {}

\* A task may start: no app code on the stack, no microtask queued.
Quiet == call.kind = "none" /\ ~Pending

\* A microtask after the checkpoint may run: no app code on the stack, every teardown check ran.
AfterCheckpoint == call.kind = "none" /\ \A q \in Regions : checks[q] = 0

\* The app acts: at the top of a task, or inside app code the runtime called.
AppActs == call.kind # "none" \/ ~Pending

\* Inside app code the runtime called (the runner checks each move the docs allow there can be
\* taken: src/models.ts `app_calls`).
InAppCall == call.kind # "none"

Init ==
    /\ dom = [r \in Regions |-> "out"]
    /\ left = 0
    /\ checks = [r \in Regions |-> 0]
    /\ life = [r \in Regions |-> Life!Initial]
    /\ visit = [r \in Regions |-> 0]
    /\ wake = [r \in Regions |-> Wake!Initial]
    /\ run = [r \in Regions |-> "none"]
    /\ run_of = [r \in Regions |-> 0]
    /\ late = [r \in Regions |-> {}]
    /\ call = NoCall
    /\ app = [r \in Regions |-> FALSE]
    /\ app_of = [r \in Regions |-> 0]
    /\ fx = [r \in Regions |-> FALSE]
    /\ ends = [r \in Regions |-> [v \in Visits |-> 0]]
    /\ mounts = [r \in Regions |-> [v \in Visits |-> 0]]
    /\ broke = [r \in Regions |-> [v \in Visits |-> FALSE]]
    /\ owed_say = [r \in Regions |-> {}]
    /\ said = [r \in Regions |-> [v \in Visits |-> FALSE]]

\* The app puts r on the page. Detached, a new lifetime starts: connected, then scheduled, its wake
\* armed. Still in its lifetime (moved out and back before its teardown check), it goes on as it was.
Connects(r) ==
    /\ AppActs
    /\ dom[r] = "out"
    /\ dom' = [dom EXCEPT ![r] = "in"]
    /\ IF life[r] = "detached"
       THEN /\ visit[r] < MaxVisits
            /\ LifeMay(r, "connected") /\ "scheduled" \in Life!Steps["connected"]
            /\ visit' = [visit EXCEPT ![r] = visit[r] + 1]
            /\ life' = [life EXCEPT ![r] = "scheduled"]
            /\ wake' = IF wake[r] = "cold" /\ WakeMay(r, "armed")
                       THEN [wake EXCEPT ![r] = "armed"] ELSE wake
       ELSE /\ wake' = IF Bug("rearm_on_move") /\ wake[r] \in {"awake", "failed"}
                       THEN [wake EXCEPT ![r] = "armed"] ELSE wake
            /\ UNCHANGED <<visit, life>>
    /\ UNCHANGED <<left, checks, run, run_of, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say, said>>

\* The app takes r off the page: its teardown check is queued. (The app takes regions off at most
\* MaxLeaves times in all, so the work it starts is bounded.)
Leaves(r) ==
    /\ AppActs
    /\ dom[r] = "in"
    /\ left < MaxLeaves
    /\ left' = left + 1
    /\ dom' = [dom EXCEPT ![r] = "out"]
    /\ checks' = [checks EXCEPT ![r] = checks[r] + 1]
    /\ IF Bug("lost_turn") /\ run[r] = "queued"
       THEN run' = [run EXCEPT ![r] = "none"] /\ run_of' = [run_of EXCEPT ![r] = 0]
       ELSE UNCHANGED <<run, run_of>>
    /\ UNCHANGED <<life, visit, wake, late, call, app, app_of, fx, ends, mounts, broke, owed_say,
                   said>>

\* The app navigates away: every region on the page leaves at once.
NavigatesAway ==
    /\ AppActs
    /\ \E r \in Regions : dom[r] = "in"
    /\ left < MaxLeaves
    /\ left' = left + 1
    /\ dom' = [r \in Regions |-> "out"]
    /\ checks' = [r \in Regions |-> IF dom[r] = "in" THEN checks[r] + 1 ELSE checks[r]]
    /\ UNCHANGED <<life, visit, wake, run, run_of, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say, said>>

\* r's schedule fires, or a visitor touches it: the wake starts, and asks for its code.
Fires(r) ==
    /\ AppActs
    /\ dom[r] = "in"
    /\ wake[r] = "armed"
    /\ WakeMay(r, "waking")
    /\ wake' = [wake EXCEPT ![r] = "waking"]
    /\ run' = [run EXCEPT ![r] = "asking"]
    /\ run_of' = [run_of EXCEPT ![r] = visit[r]]
    /\ UNCHANGED <<dom, left, checks, life, visit, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say, said>>

App ==
    \/ \E r \in Regions : Connects(r)
    \/ \E r \in Regions : Leaves(r)
    \/ NavigatesAway
    \/ \E r \in Regions : Fires(r)

\* A teardown check of r finds it off the page and its lifetime not yet ended.
Ends(r) == checks[r] > 0 /\ dom[r] = "out" /\ (life[r] # "detached" \/ Bug("no_detached_check"))

\* What ends with r's lifetime: its run, made STALE. A load still out lands later; a failure of its
\* code is still said.
Stale(r) == Ends(r) /\ ~Bug("no_stale_end")

\* The microtask checkpoint: every queued teardown check runs. A region off the page ends its
\* lifetime: detached, its wake cold, its island let go.
Checkpoint ==
    /\ call.kind = "none"
    /\ \A r \in Regions : ~fx[r]
    /\ \E r \in Regions : checks[r] > 0
    /\ \A r \in Regions : Ends(r) => LifeMay(r, "detached") \/ Bug("no_detached_check")
    /\ checks' = [r \in Regions |-> 0]
    /\ life' = [r \in Regions |-> IF Ends(r) THEN "detached" ELSE life[r]]
    /\ wake' = [r \in Regions |->
           IF Ends(r) /\ ~Bug("teardown_keeps_wake") THEN "cold" ELSE wake[r]]
    /\ app' = [r \in Regions |-> IF Ends(r) THEN FALSE ELSE app[r]]
    /\ fx' = [r \in Regions |-> IF Ends(r) THEN FALSE ELSE fx[r]]
    /\ run' = [r \in Regions |-> IF Stale(r) THEN "none" ELSE run[r]]
    /\ run_of' = [r \in Regions |-> IF Stale(r) THEN 0 ELSE run_of[r]]
    /\ late' = [r \in Regions |->
           IF Stale(r) /\ run[r] = "loading" THEN late[r] \cup {run_of[r]} ELSE late[r]]
    /\ owed_say' = [r \in Regions |->
           IF Stale(r) /\ run[r] \in {"broke", "threw"} THEN owed_say[r] \cup {run_of[r]}
           ELSE owed_say[r]]
    /\ ends' = [r \in Regions |->
           IF Ends(r)
           THEN [ends[r] EXCEPT ![visit[r]] = @ + (IF Bug("no_detached_check") THEN checks[r] ELSE 1)]
           ELSE ends[r]]
    /\ UNCHANGED <<dom, left, visit, call, app_of, mounts, broke, said>>

\* r's code is asked for (a microtask after the checkpoint): its load is out. A wake whose region
\* left before this asks for nothing.
Asks(r) ==
    /\ AfterCheckpoint
    /\ run[r] = "asking"
    /\ run' = [run EXCEPT ![r] = "loading"]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, call, app, app_of, fx, ends,
                   mounts, broke, owed_say, said>>

\* r's code lands (a task), for its lifetime: the module's own code starts to run.
Lands(r) ==
    /\ run[r] = "loading"
    /\ Quiet
    /\ call' = Called("module", r, run_of[r], 1)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, app, app_of, fx, ends,
                   mounts, broke, owed_say, said>>

\* A load an ended lifetime left lands (a task): its module's code runs all the same.
LandsLate(r, v) ==
    /\ v \in late[r]
    /\ Quiet
    /\ late' = [late EXCEPT ![r] = @ \ {v}]
    /\ call' = Called("module", r, v, 0)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, app, app_of, fx, ends, mounts,
                   broke, owed_say, said>>

\* The module's code returns, or throws (a broken module). Its lifetime's own load is answered in a
\* microtask (`Takes`); a STALE one's answer mounts nothing, and what it threw is said.
Evaluated(r, ok) ==
    /\ call.kind = "module"
    /\ call.r = r
    /\ call' = NoCall
    /\ IF call.n = 0
       THEN /\ IF ok
               THEN IF Bug("late_asks_turn") /\ run[r] = "none" /\ life[r] # "detached"
                    THEN /\ run' = [run EXCEPT ![r] = "queued"]
                         /\ run_of' = [run_of EXCEPT ![r] = call.v]
                         /\ UNCHANGED <<broke, owed_say>>
                    ELSE UNCHANGED <<run, run_of, broke, owed_say>>
               ELSE /\ broke' = [broke EXCEPT ![r][call.v] = TRUE]
                    /\ owed_say' = [owed_say EXCEPT ![r] = @ \cup {call.v}]
                    /\ UNCHANGED <<run, run_of>>
       ELSE /\ run' = [run EXCEPT ![r] = IF ok THEN "landed" ELSE "broke"]
            /\ broke' = IF ok THEN broke ELSE [broke EXCEPT ![r][call.v] = TRUE]
            /\ UNCHANGED <<run_of, owed_say>>
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, late, app, app_of, fx, ends, mounts, said>>

\* The module's answer is taken (a microtask): one that loaded waits for its turn; a broken one
\* fails the wake, said.
Takes(r) ==
    /\ AfterCheckpoint
    /\ run[r] \in {"landed", "broke"}
    /\ IF run[r] = "landed"
       THEN /\ run' = [run EXCEPT ![r] = "queued"]
            /\ UNCHANGED <<run_of, wake, said>>
       ELSE /\ run' = [run EXCEPT ![r] = "none"]
            /\ run_of' = [run_of EXCEPT ![r] = 0]
            /\ IF Bug("broken_goes_cold")
               THEN /\ wake' = [wake EXCEPT ![r] = "cold"]
                    /\ UNCHANGED said
               ELSE /\ WakeMay(r, "failed")
                    /\ wake' = [wake EXCEPT ![r] = "failed"]
                    /\ said' = [said EXCEPT ![r][run_of[r]] = TRUE]
    /\ UNCHANGED <<dom, left, checks, life, visit, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say>>

\* The drain gives r its turn (a task): its component's code starts to run.
GetsTurn(r) ==
    /\ run[r] = "queued"
    /\ Quiet
    /\ run' = [run EXCEPT ![r] = "mounting"]
    /\ call' = Called("mount", r, run_of[r], 1)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, app, app_of, fx, ends, mounts,
                   broke, owed_say, said>>

\* r's component's code returns or throws. An attempt that throws is run again, up to the third. Returned with r on the page, the island is live and its effects are queued; returned
\* off the page, it is let go at once and mounts nothing. A throw is the app's failure.
Mounts(r, ok) ==
    /\ call.kind = "mount"
    /\ call.r = r
    /\ run[r] = "mounting"
    /\ IF ~ok /\ call.n < 3
       THEN /\ call' = Called("mount", r, call.v, call.n + 1)
            /\ UNCHANGED <<run, app, app_of, fx, broke>>
       ELSE /\ call' = IF Bug("throw_keeps_stack") /\ ~ok THEN call ELSE NoCall
            /\ run' = [run EXCEPT ![r] = IF ok THEN "returned" ELSE "threw"]
            /\ IF ok /\ (dom[r] = "in" \/ Bug("mount_off_page"))
               THEN /\ app' = [app EXCEPT ![r] = TRUE]
                    /\ app_of' = [app_of EXCEPT ![r] = run_of[r]]
                    /\ fx' = [fx EXCEPT ![r] = TRUE]
               ELSE UNCHANGED <<app, app_of, fx>>
            /\ broke' = IF ok THEN broke ELSE [broke EXCEPT ![r][run_of[r]] = TRUE]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, ends, mounts, owed_say, said>>

\* Its effects run (a microtask, before the checkpoint): app code again.
EffectsRun(r) ==
    /\ call.kind = "none"
    /\ fx[r]
    /\ fx' = [fx EXCEPT ![r] = FALSE]
    /\ mounts' = [mounts EXCEPT ![r][app_of[r]] = @ + 1]
    /\ call' = Called("effects", r, app_of[r], 1)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, app, app_of, ends, broke,
                   owed_say, said>>

\* Its effects return.
EffectsReturn(r) ==
    /\ call.kind = "effects"
    /\ call.r = r
    /\ call' = NoCall
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, app, app_of, fx, ends,
                   mounts, broke, owed_say, said>>

\* The wake settles (a microtask, once its effects ran): awake with the island live, cold with
\* nothing mounted, or failed, said.
Settles(r) ==
    /\ AfterCheckpoint
    /\ ~fx[r]
    /\ run[r] \in {"returned", "threw"}
    /\ run' = [run EXCEPT ![r] = "none"]
    /\ run_of' = [run_of EXCEPT ![r] = 0]
    /\ IF run[r] = "returned"
       THEN /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, IF app[r] THEN "awake" ELSE "cold")
                       THEN [wake EXCEPT ![r] = IF app[r] THEN "awake" ELSE "cold"] ELSE wake
            /\ UNCHANGED said
       ELSE /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, "failed")
                       THEN [wake EXCEPT ![r] = "failed"] ELSE wake
            /\ said' = IF Bug("throw_unsaid") THEN said ELSE [said EXCEPT ![r][run_of[r]] = TRUE]
    /\ UNCHANGED <<dom, left, checks, life, visit, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say>>

\* A failure of a STALE run's code is said (a microtask).
Says(r, v) ==
    /\ AfterCheckpoint
    /\ v \in owed_say[r]
    /\ owed_say' = [owed_say EXCEPT ![r] = @ \ {v}]
    /\ said' = [said EXCEPT ![r][v] = TRUE]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, call, app, app_of, fx,
                   ends, mounts, broke>>

\* What each region is owed: its teardown checks run, a load it started lands, app code the
\* runtime called in it returns, and every microtask queued for it runs.
Owers == Regions
Busy(r) ==
    \/ checks[r] > 0
    \/ run[r] # "none"
    \/ call.r = r
    \/ wake[r] = "waking"
    \/ late[r] # {}
    \/ fx[r]
    \/ owed_say[r] # {}
OwedBy(r) ==
    \/ checks[r] > 0 /\ Checkpoint
    \/ Asks(r)
    \/ Lands(r)
    \/ \E v \in Visits : LandsLate(r, v)
    \/ \E ok \in BOOLEAN : Evaluated(r, ok)
    \/ Takes(r)
    \/ GetsTurn(r)
    \/ \E ok \in BOOLEAN : Mounts(r, ok)
    \/ EffectsRun(r)
    \/ EffectsReturn(r)
    \/ Settles(r)
    \/ \E v \in Visits : Says(r, v)

LiveInItsVisit == \A r \in Regions :
    P!LiveInItsVisit(app[r], app_of[r], visit[r], dom[r] = "in" \/ checks[r] > 0)
MountsOnPage == [][\A r \in Regions : P!MountsOnPage(~app[r] /\ app'[r], dom'[r] = "in")]_vars
WakesOnce == \A r \in Regions : \A v \in Visits : P!WakesOnce(mounts[r][v])
EndsOnce == \A r \in Regions : \A v \in Visits : P!EndsOnce(ends[r][v])
LeftAtRest == \A r \in Regions :
    P!LeftAtRest(dom[r] = "out" /\ checks[r] = 0 /\ call.r # r,
                 life[r] = "detached", wake[r] = "cold", app[r], run[r] # "none")
FailureSaid == \A r \in Regions :
    /\ \A v \in Visits : P!FailureSaid(broke[r][v], Quiet, said[r][v])
    /\ visit[r] > 0 =>
       P!FailureShows(broke[r][visit[r]] /\ life[r] # "detached", Quiet, wake[r] = "failed")
WakeSettles == \A r \in Regions : (wake[r] = "waking") ~> P!WakeSettles(wake[r] = "waking")
====

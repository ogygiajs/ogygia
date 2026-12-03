---- MODULE RegionWake ----
\* Region elements and their island's wake (packages/core/src/runtime/core.ts: connectedCallback,
\* #connect, #hydrate, disconnectedCallback, #teardown; hydrate-core.ts wake_island and
\* hydrate_island; schedule.ts hydrate_turn). Each region moves its own region-life and wake
\* machines, read from their generated modules, so an arrow the code drops or adds reaches this
\* design.
\*
\* The app puts a region on the page, takes it off (a teardown check is queued, a microtask), moves
\* it (off and back on before that check runs), fires its schedule (or a visitor touches it), and
\* navigates away (every region off at once). A wake loads its code (the network's step: it lands
\* or its module is broken), waits for its turn (the drain's step), then mounts: the component's
\* own code runs, and there the app may do anything (take a region off, put one back, fire another,
\* navigate away) before it returns or throws.
\*
\* The event loop: the app's steps run in a task; the queued teardown checks all run at the
\* microtask checkpoint that ends it (`Checkpoint`), before any other task (a load, a turn). Nothing
\* async runs while the component's code is on the stack, and once it returns, its task ends: the
\* checkpoint runs before the app can act again (`due`).
EXTENDS Prelude, Planted

CONSTANTS Regions, MaxVisits, MaxLeaves

Visits == 1..MaxVisits

Life == INSTANCE Machine_core_region_machines_region_life WITH state <- "detached", stopped <- FALSE
Wake == INSTANCE Machine_core_region_machines_wake WITH state <- "cold", stopped <- FALSE

VARIABLES dom, left, checks, due, life, visit, wake, run, run_of, stack, app, app_of, ends, mounts,
          said

vars == <<dom, left, checks, due, life, visit, wake, run, run_of, stack, app, app_of, ends, mounts,
          said>>

P == INSTANCE RegionPromise

LifeMay(r, to) == to \in Life!Steps[life[r]]
WakeMay(r, to) == to \in Wake!Steps[wake[r]]

\* No task can start: app code is on the stack, or a microtask is queued.
Quiet == stack = "none" /\ \A q \in Regions : checks[q] = 0

Init ==
    /\ dom = [r \in Regions |-> "out"]
    /\ left = [r \in Regions |-> 0]
    /\ checks = [r \in Regions |-> 0]
    /\ due = FALSE
    /\ life = [r \in Regions |-> Life!Initial]
    /\ visit = [r \in Regions |-> 0]
    /\ wake = [r \in Regions |-> Wake!Initial]
    /\ run = [r \in Regions |-> "none"]
    /\ run_of = [r \in Regions |-> 0]
    /\ stack = "none"
    /\ app = [r \in Regions |-> FALSE]
    /\ app_of = [r \in Regions |-> 0]
    /\ ends = [r \in Regions |-> [v \in Visits |-> 0]]
    /\ mounts = [r \in Regions |-> [v \in Visits |-> 0]]
    /\ said = [r \in Regions |-> FALSE]

\* The app acts: at the top of a task, or inside a component's code.
AppActs == ~due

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
            /\ said' = [said EXCEPT ![r] = FALSE]
       ELSE /\ wake' = IF Bug("rearm_on_move") /\ wake[r] \in {"awake", "failed"}
                       THEN [wake EXCEPT ![r] = "armed"] ELSE wake
            /\ UNCHANGED <<visit, life, said>>
    /\ UNCHANGED <<left, checks, due, run, run_of, stack, app, app_of, ends, mounts>>

\* The app takes r off the page: its teardown check is queued. (The app takes each region off at
\* most MaxLeaves times, so the work it starts is bounded.)
Leaves(r) ==
    /\ AppActs
    /\ dom[r] = "in"
    /\ left[r] < MaxLeaves
    /\ left' = [left EXCEPT ![r] = left[r] + 1]
    /\ dom' = [dom EXCEPT ![r] = "out"]
    /\ checks' = [checks EXCEPT ![r] = checks[r] + 1]
    /\ IF Bug("lost_turn") /\ run[r] = "queued"
       THEN run' = [run EXCEPT ![r] = "none"] /\ run_of' = [run_of EXCEPT ![r] = 0]
       ELSE UNCHANGED <<run, run_of>>
    /\ UNCHANGED <<due, life, visit, wake, stack, app, app_of, ends, mounts, said>>

\* The app navigates away: every region on the page leaves at once.
NavigatesAway ==
    /\ AppActs
    /\ \E r \in Regions : dom[r] = "in"
    /\ \A r \in Regions : dom[r] = "in" => left[r] < MaxLeaves
    /\ left' = [r \in Regions |-> IF dom[r] = "in" THEN left[r] + 1 ELSE left[r]]
    /\ dom' = [r \in Regions |-> "out"]
    /\ checks' = [r \in Regions |-> IF dom[r] = "in" THEN checks[r] + 1 ELSE checks[r]]
    /\ UNCHANGED <<due, life, visit, wake, run, run_of, stack, app, app_of, ends, mounts, said>>

\* r's schedule fires, or a visitor touches it: the wake starts loading its code.
Fires(r) ==
    /\ AppActs
    /\ dom[r] = "in"
    /\ wake[r] = "armed"
    /\ WakeMay(r, "waking")
    /\ wake' = [wake EXCEPT ![r] = "waking"]
    /\ run' = [run EXCEPT ![r] = "loading"]
    /\ run_of' = [run_of EXCEPT ![r] = visit[r]]
    /\ UNCHANGED <<dom, left, checks, due, life, visit, stack, app, app_of, ends, mounts, said>>

App ==
    \/ \E r \in Regions : Connects(r)
    \/ \E r \in Regions : Leaves(r)
    \/ NavigatesAway
    \/ \E r \in Regions : Fires(r)

\* A teardown check of r finds it off the page and its lifetime not yet ended.
Ends(r) == checks[r] > 0 /\ dom[r] = "out" /\ (life[r] # "detached" \/ Bug("no_detached_check"))

\* The microtask checkpoint: every queued teardown check runs. A region off the page ends its
\* lifetime: detached, its wake cold (what was in flight in it is STALE), its island let go.
Checkpoint ==
    /\ stack = "none"
    /\ \E r \in Regions : checks[r] > 0
    /\ \A r \in Regions : Ends(r) => LifeMay(r, "detached") \/ Bug("no_detached_check")
    /\ checks' = [r \in Regions |-> 0]
    /\ due' = FALSE
    /\ life' = [r \in Regions |-> IF Ends(r) THEN "detached" ELSE life[r]]
    /\ wake' = [r \in Regions |->
           IF Ends(r) /\ ~Bug("teardown_keeps_wake") THEN "cold" ELSE wake[r]]
    /\ app' = [r \in Regions |-> IF Ends(r) THEN FALSE ELSE app[r]]
    /\ run' = [r \in Regions |-> IF Ends(r) /\ ~Bug("no_stale_end") THEN "none" ELSE run[r]]
    /\ run_of' = [r \in Regions |-> IF Ends(r) /\ ~Bug("no_stale_end") THEN 0 ELSE run_of[r]]
    /\ ends' = [r \in Regions |->
           IF Ends(r)
           THEN [ends[r] EXCEPT ![visit[r]] = @ + (IF Bug("no_detached_check") THEN checks[r] ELSE 1)]
           ELSE ends[r]]
    /\ UNCHANGED <<dom, left, visit, stack, app_of, mounts, said>>

\* r's code lands (a task): a module that loads waits for its turn; a broken one fails the wake.
Loads(r, ok) ==
    /\ run[r] = "loading"
    /\ Quiet
    /\ IF ok
       THEN /\ run' = [run EXCEPT ![r] = "queued"]
            /\ UNCHANGED <<wake, run_of, said>>
       ELSE /\ run' = [run EXCEPT ![r] = "none"]
            /\ run_of' = [run_of EXCEPT ![r] = 0]
            /\ IF wake[r] = "waking"
               THEN /\ WakeMay(r, "failed")
                    /\ wake' = [wake EXCEPT ![r] = "failed"]
                    /\ said' = [said EXCEPT ![r] = TRUE]
               ELSE UNCHANGED <<wake, said>>
    /\ UNCHANGED <<dom, left, checks, due, life, visit, stack, app, app_of, ends, mounts>>

\* The drain gives r its turn (a task): its component's code starts to run.
GetsTurn(r) ==
    /\ run[r] = "queued"
    /\ Quiet
    /\ run' = [run EXCEPT ![r] = "mounting"]
    /\ stack' = r
    /\ UNCHANGED <<dom, left, checks, due, life, visit, wake, run_of, app, app_of, ends, mounts,
                   said>>

\* r's component's code returns, and the island is live, unless the code took r off the page: then
\* nothing is mounted and the wake goes back to cold. Or it throws, and the wake fails, said. Either
\* way its task ends.
Mounts(r, ok) ==
    /\ stack = r
    /\ run[r] = "mounting"
    /\ run' = [run EXCEPT ![r] = "none"]
    /\ run_of' = [run_of EXCEPT ![r] = 0]
    /\ stack' = IF Bug("throw_keeps_stack") /\ ~ok THEN r ELSE "none"
    /\ due' = \E q \in Regions : checks[q] > 0
    /\ IF ok /\ dom[r] = "in"
       THEN /\ app' = [app EXCEPT ![r] = TRUE]
            /\ app_of' = [app_of EXCEPT ![r] = run_of[r]]
            /\ mounts' = [mounts EXCEPT ![r][run_of[r]] = @ + 1]
            /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, "awake")
                       THEN [wake EXCEPT ![r] = "awake"] ELSE wake
            /\ UNCHANGED said
       ELSE IF ok
       THEN /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, "cold")
                       THEN [wake EXCEPT ![r] = "cold"] ELSE wake
            /\ UNCHANGED <<app, app_of, mounts, said>>
       ELSE /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, "failed")
                       THEN [wake EXCEPT ![r] = "failed"] ELSE wake
            /\ said' = IF Bug("throw_unsaid") THEN said ELSE [said EXCEPT ![r] = TRUE]
            /\ UNCHANGED <<app, app_of, mounts>>
    /\ UNCHANGED <<dom, left, checks, life, visit, ends>>

\* What each region is owed: its teardown checks run, and a wake it started ends (its code lands,
\* its turn comes, its component's code returns).
Owers == Regions
Busy(r) == checks[r] > 0 \/ run[r] # "none" \/ stack = r \/ wake[r] = "waking"
OwedBy(r) ==
    \/ checks[r] > 0 /\ Checkpoint
    \/ \E ok \in BOOLEAN : Loads(r, ok)
    \/ GetsTurn(r)
    \/ \E ok \in BOOLEAN : Mounts(r, ok)

LiveInItsVisit == \A r \in Regions :
    P!LiveInItsVisit(app[r], app_of[r], visit[r], dom[r] = "in" \/ checks[r] > 0)
WakesOnce == \A r \in Regions : \A v \in Visits : P!WakesOnce(mounts[r][v])
EndsOnce == \A r \in Regions : \A v \in Visits : P!EndsOnce(ends[r][v])
LeftAtRest == \A r \in Regions :
    P!LeftAtRest(dom[r] = "out" /\ checks[r] = 0 /\ stack # r,
                 life[r] = "detached", wake[r] = "cold", app[r], run[r] # "none")
FailureSaid == \A r \in Regions : P!FailureSaid(wake[r] = "failed", said[r])
WakeSettles == \A r \in Regions : (wake[r] = "waking") ~> P!WakeSettles(wake[r] = "waking")
====

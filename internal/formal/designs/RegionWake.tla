---- MODULE RegionWake ----
\* Region elements and their island's wake (packages/core/src/runtime/core.ts: connectedCallback,
\* #connect, #hydrate, disconnectedCallback, #teardown, the wake link's render_failed;
\* hydrate-core.ts wake_island and hydrate_island; render-catcher.ts; schedule.ts hydrate_turn;
\* load-scheduler.ts, the downloads line a wake takes a slot of before it asks for its code).
\* Each region moves its own region-life and wake machines, read from their generated modules, so an
\* arrow the code drops or adds reaches this design.
\*
\* The app puts a region on the page, takes it off (a teardown check is queued, a microtask), moves
\* it (off and back on before that check runs), fires its schedule (or a visitor touches it),
\* navigates away (every region off at once), and changes a value a live island reads (its render
\* runs again). A wake first waits for a slot of the downloads line, which comes in a later task,
\* never the one that asked: in between the app may take the region off, move it or navigate away,
\* and a slot that comes once its lifetime ended is handed straight back, asking for nothing. With
\* its slot, the wake loads its code: the network's step, and then the module's own top-level code
\* runs (app code: it may do anything, and it returns or throws). It waits for its turn (the
\* drain's step), then mounts: the component's own code runs (app code again), and a component that
\* throws is run again, up to three times in all (hydration's strict attempt, its recovering
\* attempt, and Svelte's own client render when that one throws too, which starts from an empty
\* region). One that throws all three times leaves the server markup as it was. Once it returned on
\* the page, its effects run (`$effect`, `onMount`: app code again, which may throw: the wake fails,
\* said as a failed hydrate, and the island is taken down, its markup gone), and the wake settles.
\* Awake, a render that runs again is app code too: one that throws is caught by the region's own
\* boundary, said once as a failed re-render, and the island is taken down, its wake failed.
\*
\* The event loop: the app's steps run in a task, or inside app code the runtime called (`call`).
\* What the runtime does once that code returns runs in microtasks, in the order it was queued: a
\* mounted component's effects first (Svelte queued their run as hydrating began, before the
\* component's own code queued anything: `EffectsRun`), then the teardown checks (`Checkpoint`),
\* then a wake given its slot asks for its code (`Asks`), the module's answer is taken (`Takes`), the
\* wake settles (`Settles`), a failure is said (`Says`) and a boundary hands on a render's throw
\* (`Caught`). No task (a load, a turn, the app at the top of a task) starts until they all ran.
\*
\* A teardown makes what its lifetime had in flight STALE, never gone: a load out lands later
\* (`late`), its module's code runs, and its answer mounts nothing; a throw of its code is said. A
\* slot still to come is left in the line (`late_slot`), handed back as it comes. A place of the line
\* (`places`, the lifetimes holding one) is the download's: a load still out keeps it until it is
\* done, its lifetime over or not.
EXTENDS Prelude, Planted

CONSTANTS Regions, MaxVisits, MaxLeaves, MaxRenders

Visits == 1..MaxVisits

Life == INSTANCE Machine_core_region_machines_region_life WITH state <- "detached", stopped <- FALSE
Wake == INSTANCE Machine_core_region_machines_wake WITH state <- "cold", stopped <- FALSE

VARIABLES dom, left, checks, life, visit, wake, run, run_of, late, call, app, app_of, fx, ends,
          mounts, broke, owed_say, said, rr, renders, markup, hooked, late_slot, places

vars == <<dom, left, checks, life, visit, wake, run, run_of, late, call, app, app_of, fx, ends,
          mounts, broke, owed_say, said, rr, renders, markup, hooked, late_slot, places>>

P == INSTANCE RegionPromise

LifeMay(r, to) == to \in Life!Steps[life[r]]
WakeMay(r, to) == to \in Wake!Steps[wake[r]]

\* No app code is running. `n` is a component's attempt (1 to 3, one more after each throw); a
\* module's code runs with `n` 1 for its lifetime's own load, and 0 for a load that lands STALE.
NoCall == [kind |-> "none", r |-> "none", v |-> 0, n |-> 0]
Called(kind, r, v, n) == [kind |-> kind, r |-> r, v |-> v, n |-> n]

\* Microtasks the runtime queued: a teardown check, a module's answer to take, effects to run, a
\* wake to settle, a failure to say, a render to run again or a boundary's throw to hand on.
Pending == \E q \in Regions :
    \/ checks[q] > 0
    \/ run[q] \in {"asking", "landed", "broke", "returned", "threw", "fxthrew"}
    \/ fx[q]
    \/ owed_say[q] # {}
    \/ rr[q] # "none"

\* A task may start: no app code on the stack, no microtask queued.
Quiet == call.kind = "none" /\ ~Pending

\* A microtask after the checkpoint may run: no app code on the stack, every teardown check ran.
AfterCheckpoint == call.kind = "none" /\ \A q \in Regions : checks[q] = 0

\* The app acts: at the top of a task, or inside app code the runtime called.
AppActs == call.kind # "none" \/ ~Pending

\* Inside app code the runtime called, and which. The runner writes its own from `call` (src/run.ts
\* `app_may`), never from these, and checks each move the docs allow there can be taken, in each kind.
InAppCall == call.kind # "none"
AppCode == call.kind

\* A failure said: with a failed wake's code (`island_hydrate_failed`, `island_load_failed`), or a
\* failed re-render's (`region_rerender_failed`).
Unsaid == "no"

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
    /\ said = [r \in Regions |-> [v \in Visits |-> Unsaid]]
    /\ rr = [r \in Regions |-> "none"]
    /\ renders = 0
    \* What each region shows: the server's markup, its live island's, or nothing (a boundary took
    \* it, or the island was let go).
    /\ markup = [r \in Regions |-> "server"]
    \* What each region's plugins were told: its regionMount hooks less its regionUnmount hooks.
    /\ hooked = [r \in Regions |-> 0]
    \* The lifetimes whose slot is still in the downloads line though they ended, and the lifetimes
    \* holding a place of the line (from their slot's coming until their code's answer is taken, or,
    \* their lifetime over by then, until their load lands).
    /\ late_slot = [r \in Regions |-> {}]
    /\ places = [r \in Regions |-> {}]

\* The hooks a step tells (the plugin docs' pairing): regionMount as a wake starts, and its one
\* regionUnmount as that wake is over (it fails, ends with no island, or its region is torn down).
Under(w) == w \in {"waking", "awake"}
Told == hooked' = [r \in Regions |->
           hooked[r]
             + (IF wake'[r] = "waking" /\ wake[r] # "waking" THEN 1 ELSE 0)
             - (IF Under(wake[r]) /\ ~Under(wake'[r])
                   /\ ~(Bug("failed_keeps_mount") /\ wake'[r] = "failed")
                THEN 1 ELSE 0)]

\* The app puts r on the page. Detached, a new lifetime starts with the server's markup: connected,
\* then scheduled, its wake armed. Still in its lifetime (moved out and back before its teardown
\* check), it goes on as it was.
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
            /\ markup' = [markup EXCEPT ![r] = "server"]
       ELSE /\ wake' = IF Bug("rearm_on_move") /\ wake[r] \in {"awake", "failed"}
                       THEN [wake EXCEPT ![r] = "armed"] ELSE wake
            /\ UNCHANGED <<visit, life, markup>>
    /\ UNCHANGED <<left, checks, run, run_of, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say, said, rr, renders>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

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
                   said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* The app navigates away: every region on the page leaves at once.
NavigatesAway ==
    /\ AppActs
    /\ \E r \in Regions : dom[r] = "in"
    /\ left < MaxLeaves
    /\ left' = left + 1
    /\ dom' = [r \in Regions |-> "out"]
    /\ checks' = [r \in Regions |-> IF dom[r] = "in" THEN checks[r] + 1 ELSE checks[r]]
    /\ UNCHANGED <<life, visit, wake, run, run_of, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say, said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* r's schedule fires, or a visitor touches it: the wake starts, and asks the downloads line for a
\* slot.
Fires(r) ==
    /\ AppActs
    /\ dom[r] = "in"
    /\ wake[r] = "armed"
    /\ WakeMay(r, "waking")
    /\ wake' = [wake EXCEPT ![r] = "waking"]
    /\ run' = [run EXCEPT ![r] = "slot"]
    /\ run_of' = [run_of EXCEPT ![r] = visit[r]]
    /\ UNCHANGED <<dom, left, checks, life, visit, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say, said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* The app changes a value r's live island reads (at the top of a task; MaxRenders in all): its
\* render runs again, in a microtask.
Updates(r) ==
    /\ Quiet
    /\ app[r]
    /\ wake[r] = "awake"
    /\ renders < MaxRenders
    /\ renders' = renders + 1
    /\ rr' = [rr EXCEPT ![r] = "queued"]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, call, app, app_of, fx,
                   ends, mounts, broke, owed_say, said, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

App ==
    \/ \E r \in Regions : Connects(r)
    \/ \E r \in Regions : Leaves(r)
    \/ NavigatesAway
    \/ \E r \in Regions : Fires(r)
    \/ \E r \in Regions : Updates(r)

\* A teardown check of r finds it off the page and its lifetime not yet ended.
Ends(r) == checks[r] > 0 /\ dom[r] = "out" /\ (life[r] # "detached" \/ Bug("no_detached_check"))

\* What ends with r's lifetime: its run, made STALE. A load still out lands later; a failure of its
\* code is still said.
Stale(r) == Ends(r) /\ ~Bug("no_stale_end")

\* A throw r's lifetime made that its teardown finds not yet said: a component's or its effects'
\* (said later, as its wake's), or a render's its boundary has not handed on yet (said as the
\* teardown lets the island go).
OwesSay(r) == Stale(r) /\ run[r] \in {"broke", "threw", "fxthrew"}
RenderLeftUnsaid(r) == Ends(r) /\ rr[r] = "caught"

\* The microtask checkpoint: every queued teardown check runs. A region off the page ends its
\* lifetime: detached, its wake cold, its island let go (its markup with it).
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
    /\ markup' = [r \in Regions |-> IF Ends(r) /\ app[r] THEN "gone" ELSE markup[r]]
    /\ fx' = [r \in Regions |-> IF Ends(r) THEN FALSE ELSE fx[r]]
    /\ run' = [r \in Regions |-> IF Stale(r) THEN "none" ELSE run[r]]
    /\ run_of' = [r \in Regions |-> IF Stale(r) THEN 0 ELSE run_of[r]]
    /\ late' = [r \in Regions |->
           IF Stale(r) /\ run[r] = "loading" THEN late[r] \cup {run_of[r]} ELSE late[r]]
    /\ late_slot' = [r \in Regions |->
           IF Stale(r) /\ run[r] = "slot" THEN late_slot[r] \cup {run_of[r]} ELSE late_slot[r]]
    /\ places' = [r \in Regions |->
           IF Stale(r) /\ run[r] # "loading" THEN places[r] \ {run_of[r]} ELSE places[r]]
    /\ owed_say' = [r \in Regions |->
           IF OwesSay(r) /\ ~(Bug("left_throw_unsaid") /\ run[r] = "fxthrew")
           THEN owed_say[r] \cup {run_of[r]}
           ELSE owed_say[r]]
    /\ rr' = [r \in Regions |-> IF RenderLeftUnsaid(r) THEN "none" ELSE rr[r]]
    /\ said' = [r \in Regions |->
           IF RenderLeftUnsaid(r) /\ ~Bug("left_throw_unsaid")
           THEN [said[r] EXCEPT ![app_of[r]] = "render"]
           ELSE said[r]]
    /\ ends' = [r \in Regions |->
           IF Ends(r)
           THEN [ends[r] EXCEPT ![visit[r]] = @ + (IF Bug("no_detached_check") THEN checks[r] ELSE 1)]
           ELSE ends[r]]
    /\ UNCHANGED <<dom, left, visit, call, app_of, mounts, broke, renders>>
    /\ Told

\* r's slot of the downloads line comes (a task of its own, never the one that asked): r holds a
\* place of the line, and asks for its code in a microtask (`Asks`).
SlotComes(r) ==
    /\ run[r] = "slot"
    /\ Quiet
    /\ run' = [run EXCEPT ![r] = "asking"]
    /\ places' = [places EXCEPT ![r] = @ \cup {run_of[r]}]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, call, app, app_of, fx, ends,
                   mounts, broke, owed_say, said, rr, renders, markup, late_slot>>
    /\ Told

\* A slot an ended lifetime left in the line comes (a task): its wait is STALE, so the slot is
\* handed straight back, and nothing is asked for.
SlotComesLate(r, v) ==
    /\ v \in late_slot[r]
    /\ Quiet
    /\ late_slot' = [late_slot EXCEPT ![r] = @ \ {v}]
    /\ IF Bug("slot_skips_stale") /\ run[r] = "none"
       THEN /\ run' = [run EXCEPT ![r] = "asking"]
            /\ run_of' = [run_of EXCEPT ![r] = v]
            /\ places' = [places EXCEPT ![r] = @ \cup {v}]
       ELSE /\ places' = IF Bug("slot_kept") THEN [places EXCEPT ![r] = @ \cup {v}] ELSE places
            /\ UNCHANGED <<run, run_of>>
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, late, call, app, app_of, fx, ends, mounts,
                   broke, owed_say, said, rr, renders, markup>>
    /\ Told

\* r's code is asked for (a microtask after its slot came): its load is out.
Asks(r) ==
    /\ AfterCheckpoint
    /\ run[r] = "asking"
    /\ run' = [run EXCEPT ![r] = "loading"]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, call, app, app_of, fx, ends,
                   mounts, broke, owed_say, said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* r's code lands (a task), for its lifetime: the module's own code starts to run.
Lands(r) ==
    /\ run[r] = "loading"
    /\ Quiet
    /\ call' = Called("module", r, run_of[r], 1)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, app, app_of, fx, ends,
                   mounts, broke, owed_say, said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* A load an ended lifetime left lands (a task): its module's code runs all the same.
LandsLate(r, v) ==
    /\ v \in late[r]
    /\ Quiet
    /\ late' = [late EXCEPT ![r] = @ \ {v}]
    /\ call' = Called("module", r, v, 0)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, app, app_of, fx, ends, mounts,
                   broke, owed_say, said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* The module's code returns, or throws (a broken module). Its lifetime's own load is answered in a
\* microtask (`Takes`); a STALE one's answer mounts nothing, what it threw is said, and its download
\* is done, so its place of the line goes back.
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
    /\ places' = IF call.n = 0 THEN [places EXCEPT ![r] = @ \ {call.v}] ELSE places
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, late, app, app_of, fx, ends, mounts, said,
                   rr, renders, markup, late_slot>>
    /\ Told

\* The module's answer is taken (a microtask): one that loaded waits for its turn; a broken one
\* fails the wake, said.
Takes(r) ==
    /\ AfterCheckpoint
    /\ run[r] \in {"landed", "broke"}
    /\ places' = [places EXCEPT ![r] = @ \ {run_of[r]}]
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
                    /\ said' = [said EXCEPT ![r][run_of[r]] = "wake"]
    /\ UNCHANGED <<dom, left, checks, life, visit, late, call, app, app_of, fx, ends, mounts, broke,
                   owed_say, rr, renders, markup, late_slot>>
    /\ Told

\* The drain gives r its turn (a task): its component's code starts to run.
GetsTurn(r) ==
    /\ run[r] = "queued"
    /\ Quiet
    /\ run' = [run EXCEPT ![r] = "mounting"]
    /\ call' = Called("mount", r, run_of[r], 1)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, app, app_of, fx, ends, mounts,
                   broke, owed_say, said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* r's component's code returns or throws. An attempt that throws is run again, up to the third,
\* which starts from an empty region (Svelte's client render). Returned with r on the page, the
\* island is live and its effects are queued; returned off the page, it is let go at once and mounts
\* nothing. A throw is the app's failure, and a third one leaves the server markup as it was.
Mounts(r, ok) ==
    /\ call.kind = "mount"
    /\ call.r = r
    /\ run[r] = "mounting"
    /\ IF ~ok /\ call.n < 3
       THEN /\ call' = Called("mount", r, call.v, call.n + 1)
            /\ markup' = IF call.n = 2 THEN [markup EXCEPT ![r] = "gone"] ELSE markup
            /\ UNCHANGED <<run, app, app_of, fx, broke>>
       ELSE /\ call' = IF Bug("throw_keeps_stack") /\ ~ok THEN call ELSE NoCall
            /\ run' = [run EXCEPT ![r] = IF ok THEN "returned" ELSE "threw"]
            /\ IF ok /\ (dom[r] = "in" \/ Bug("mount_off_page"))
               THEN /\ app' = [app EXCEPT ![r] = TRUE]
                    /\ app_of' = [app_of EXCEPT ![r] = run_of[r]]
                    /\ fx' = [fx EXCEPT ![r] = TRUE]
                    /\ markup' = [markup EXCEPT ![r] = "island"]
               ELSE /\ markup' = [markup EXCEPT ![r] =
                          IF ok THEN "gone"
                          ELSE IF Bug("failed_hydrate_wipes") THEN markup[r] ELSE "server"]
                    /\ UNCHANGED <<app, app_of, fx>>
            /\ broke' = IF ok THEN broke ELSE [broke EXCEPT ![r][run_of[r]] = TRUE]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, ends, mounts, owed_say, said,
                   rr, renders>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* Its effects run (a microtask, before the checkpoint): app code again.
EffectsRun(r) ==
    /\ call.kind = "none"
    /\ fx[r]
    /\ fx' = [fx EXCEPT ![r] = FALSE]
    /\ mounts' = [mounts EXCEPT ![r][app_of[r]] = @ + 1]
    /\ call' = Called("effects", r, app_of[r], 1)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, app, app_of, ends, broke,
                   owed_say, said, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* Its effects return, or throw: the region's boundary takes the throw (the island's markup goes),
\* and the wake, once it settles, fails.
EffectsReturn(r, ok) ==
    /\ call.kind = "effects"
    /\ call.r = r
    /\ call' = NoCall
    /\ IF ok \/ Bug("effect_throw_ignored")
       THEN UNCHANGED run
       ELSE run' = [run EXCEPT ![r] = "fxthrew"]
    /\ broke' = IF ok THEN broke ELSE [broke EXCEPT ![r][call.v] = TRUE]
    /\ markup' = IF ok THEN markup ELSE [markup EXCEPT ![r] = "gone"]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run_of, late, app, app_of, fx, ends,
                   mounts, owed_say, said, rr, renders>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* The wake settles (a microtask, once its effects ran): awake with the island live; cold with
\* nothing mounted, or failed, said. Failed by its effects, its island is taken down.
Settles(r) ==
    /\ AfterCheckpoint
    /\ ~fx[r]
    /\ run[r] \in {"returned", "threw", "fxthrew"}
    /\ run' = [run EXCEPT ![r] = "none"]
    /\ run_of' = [run_of EXCEPT ![r] = 0]
    /\ CASE run[r] = "returned" ->
              /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, IF app[r] THEN "awake" ELSE "cold")
                         THEN [wake EXCEPT ![r] = IF app[r] THEN "awake" ELSE "cold"] ELSE wake
              /\ UNCHANGED <<said, app>>
         [] run[r] = "threw" ->
              /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, "failed")
                         THEN [wake EXCEPT ![r] = "failed"] ELSE wake
              /\ said' = IF Bug("throw_unsaid") THEN said
                         ELSE [said EXCEPT ![r][run_of[r]] = "wake"]
              /\ UNCHANGED app
         [] run[r] = "fxthrew" ->
              /\ wake' = IF wake[r] = "waking" /\ WakeMay(r, "failed")
                         THEN [wake EXCEPT ![r] = "failed"] ELSE wake
              /\ said' = IF Bug("effect_throw_unsaid") THEN said
                         ELSE [said EXCEPT ![r][run_of[r]] = "wake"]
              /\ app' = IF Bug("effect_throw_keeps_island") THEN app
                        ELSE [app EXCEPT ![r] = FALSE]
    /\ UNCHANGED <<dom, left, checks, life, visit, late, call, app_of, fx, ends, mounts, broke,
                   owed_say, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* A failure of a STALE run's code is said (a microtask).
Says(r, v) ==
    /\ AfterCheckpoint
    /\ v \in owed_say[r]
    /\ owed_say' = [owed_say EXCEPT ![r] = @ \ {v}]
    /\ said' = [said EXCEPT ![r][v] = "wake"]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, call, app, app_of, fx,
                   ends, mounts, broke, rr, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* r's live island renders again (a microtask): app code.
Renders(r) ==
    /\ call.kind = "none"
    /\ rr[r] = "queued"
    /\ rr' = [rr EXCEPT ![r] = "none"]
    /\ call' = Called("render", r, app_of[r], 1)
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, app, app_of, fx, ends,
                   mounts, broke, owed_say, said, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* The render returns, or throws: the region's boundary takes the throw (the island's markup goes)
\* and hands it on in a microtask.
Rendered(r, ok) ==
    /\ call.kind = "render"
    /\ call.r = r
    /\ call' = NoCall
    /\ IF ok
       THEN UNCHANGED <<rr, broke, markup>>
       ELSE /\ rr' = [rr EXCEPT ![r] = "caught"]
            /\ broke' = [broke EXCEPT ![r][call.v] = TRUE]
            /\ markup' = [markup EXCEPT ![r] = "gone"]
    /\ UNCHANGED <<dom, left, checks, life, visit, wake, run, run_of, late, app, app_of, fx, ends,
                   mounts, owed_say, said, renders>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* The boundary hands the render's throw on (a microtask, after the checkpoint): said once, the
\* island taken down, its wake failed.
Caught(r) ==
    /\ AfterCheckpoint
    /\ rr[r] = "caught"
    /\ rr' = [rr EXCEPT ![r] = "none"]
    /\ said' = IF Bug("rerender_unsaid") THEN said ELSE [said EXCEPT ![r][app_of[r]] = "render"]
    /\ IF wake[r] = "awake" /\ app[r]
       THEN /\ wake' = IF Bug("rerender_stays_awake") THEN wake ELSE [wake EXCEPT ![r] = "failed"]
            /\ app' = IF Bug("rerender_keeps_island") THEN app ELSE [app EXCEPT ![r] = FALSE]
       ELSE UNCHANGED <<wake, app>>
    /\ UNCHANGED <<dom, left, checks, life, visit, run, run_of, late, call, app_of, fx, ends,
                   mounts, broke, owed_say, renders, markup>>
    /\ UNCHANGED <<late_slot, places>>
    /\ Told

\* What each region is owed: its teardown checks run, a load it started lands, app code the
\* runtime called in it returns, and every microtask queued for it runs.
Owers == Regions
Busy(r) ==
    \/ checks[r] > 0
    \/ run[r] # "none"
    \/ call.r = r
    \/ wake[r] = "waking"
    \/ late[r] # {}
    \/ late_slot[r] # {}
    \/ fx[r]
    \/ owed_say[r] # {}
    \/ rr[r] # "none"
OwedBy(r) ==
    \/ checks[r] > 0 /\ Checkpoint
    \/ SlotComes(r)
    \/ \E v \in Visits : SlotComesLate(r, v)
    \/ Asks(r)
    \/ Lands(r)
    \/ \E v \in Visits : LandsLate(r, v)
    \/ \E ok \in BOOLEAN : Evaluated(r, ok)
    \/ Takes(r)
    \/ GetsTurn(r)
    \/ \E ok \in BOOLEAN : Mounts(r, ok)
    \/ EffectsRun(r)
    \/ \E ok \in BOOLEAN : EffectsReturn(r, ok)
    \/ Settles(r)
    \/ \E v \in Visits : Says(r, v)
    \/ Renders(r)
    \/ \E ok \in BOOLEAN : Rendered(r, ok)
    \/ Caught(r)

LiveInItsVisit == \A r \in Regions :
    P!LiveInItsVisit(app[r], app_of[r], visit[r], dom[r] = "in" \/ checks[r] > 0)
MountsOnPage == [][\A r \in Regions : P!MountsOnPage(~app[r] /\ app'[r], dom'[r] = "in")]_vars
WakesOnce == \A r \in Regions : \A v \in Visits : P!WakesOnce(mounts[r][v])
EndsOnce == \A r \in Regions : \A v \in Visits : P!EndsOnce(ends[r][v])
\* The places a region off the page holds are those of its loads still out: one more is a leak, one
\* fewer lets the line start more downloads than it may have out.
LeftAtRest == \A r \in Regions :
    P!LeftAtRest(dom[r] = "out" /\ checks[r] = 0 /\ call.r # r,
                 life[r] = "detached", wake[r] = "cold", app[r], run[r] # "none" \/ places[r] # late[r])
FailureSaid == \A r \in Regions :
    /\ \A v \in Visits : P!FailureSaid(broke[r][v], Quiet, said[r][v] # Unsaid)
    /\ visit[r] > 0 =>
       P!FailureShows(broke[r][visit[r]] /\ life[r] # "detached", Quiet, wake[r] = "failed")
FailedHoldsNothing == \A r \in Regions : P!FailedHoldsNothing(wake[r] = "failed" /\ Quiet, app[r])
FailedKeepsMarkup == \A r \in Regions :
    visit[r] > 0 =>
       P!FailedKeepsMarkup(wake[r] = "failed" /\ mounts[r][visit[r]] = 0, Quiet,
                           markup[r] = "server")
MountsPaired == \A r \in Regions : P!MountsPaired(Under(wake[r]), hooked[r])
WakeSettles == \A r \in Regions : ~P!WakeSettles(wake[r] = "waking") ~> P!WakeSettles(wake[r] = "waking")
====

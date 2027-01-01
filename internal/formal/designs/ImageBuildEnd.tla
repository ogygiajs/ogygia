---- MODULE ImageBuildEnd ----
\* @ogygia/image's build end on one builder (packages/image/src/vite/build-end.ts: `BuildEnd`, its
\* app builds and server legs; packages/image/src/vite/index.ts: the hooks that call them), and the
\* pages Kit prerenders and its adapter publishes around it.
\*
\* Each app build b starts with this plugin's first `buildApp` (`open`) and ends with its last one
\* before the adapter's (`close`). Its server leg starts (`buildStart`: `leg()`, `start()`), is
\* written (`writeBundle`: `written()`, handed the build's end), and Kit prerenders its pages, each
\* image URL holding the run's mark. On Kit 3 the legs build between the two hooks: the end is owed
\* once the leg is written and runs at `close`, after Kit's prerender, and Kit's adapter (a later
\* `buildApp`) runs only once `close` resolved. On Kit 2 the hooks are over before the legs build:
\* Kit prerenders in its own `writeBundle`, the end runs as the leg is written, and Kit adapts in
\* `closeBundle` however the write ended; another plugin's `writeBundle` can fail between Kit's and
\* this plugin's, so the end never runs. Under watch each edit rebuilds the leg: `start()` runs an
\* end still owed (and says `image_owed_end` when it fails), and a Kit 3 rebuild's end runs late,
\* as the leg is written, before its prerender, whose pages hold no mark. A rebuild may fail to
\* compile, before it writes. The end (`write_built`) is app code to the build end: it makes the
\* files, points the pages Kit wrote for its leg at them (or, failing under watch, removes the pages
\* that still hold its mark), names each file in the app build's names, and returns or throws.
\*
\* Hooks run one at a time; the end a hook calls is out until it returns. Kit's output is one
\* folder per app build in the design; on main it is one folder for the builder (shared_output).
\*
\* Not modelled: a bundle other than the leg (`leg()` null once the end is owned, a leg written to
\* another folder), a leg written twice in one round, a hook of an app build while its own end runs
\* (the lock), a leg that starts after a newer app build opened, the remote and card renames, and
\* the files themselves (build-files.ts), with the transform caches that keep one encode per file
\* (`flights.keyed` in build-files.ts `#makes` and settle.ts; Flights models the primitive). Kit 2
\* allows one app build, so a second opens on Kit 3 only. Kit empties the output folder when a
\* build starts (#2241's other symptom, "Prerendering failed"), so here Prerender(1) may run after
\* Open(2), where Kit would already have emptied the folder. Of #2249 only the later-rebuild (watch) half is shown: the
\* planted bug removes marked pages under watch only, so without watch it changes nothing, and no
\* property holds the issue's headline (two marked files from a build that exits 1, and a failed
\* image that is not said).
EXTENDS Prelude, Planted

CONSTANTS MaxBuilds, MaxEdits

Builds == 1..MaxBuilds
\* Each app build's end state, and 0: the one `BuildEnd` holds before any opens.
Apps == 0..MaxBuilds
Outcomes == {"ok", "fail"}

\* kit, watch: the Kit and whether Vite watches, the same for the whole run. cur: the app build
\* `BuildEnd` holds. life: each app build's end ("outside", "inside", "waiting": owed, "ended").
\* wend: the leg whose end an app build owes. named: an app build's ends named a file since its names
\* were last cleared. hooks: each app build's hooks ("none", "open", "closed": its last resolved,
\* "failed": its last rejected). leg: each server leg ("none", "started", "rebuilding"); late: a
\* rebuilding leg's end runs late. kitp: Kit's step in the leg's round ("none", "started",
\* "written", "prerendered", "closed": the adapter may run, "failed", "adapted"). round: the leg's
\* (re)builds; edits: the edits so far. endran: the end of the leg's round, landed ("no", "ok",
\* "fail"). out: each output folder's pages: the leg and round that prerendered them and whether they
\* hold a mark (by 0: none). pub: what the last adapter published. call: the end out. owedfail,
\* owedsaid: owed ends a rebuild's start ran that failed, and `image_owed_end`s said. last: what the
\* last step was, and what the code's call answered.
VARIABLES kit, watch, cur, life, wend, named, hooks, leg, late, kitp, round, edits, endran, out, pub,
          call, owedfail, owedsaid, last

vars == <<kit, watch, cur, life, wend, named, hooks, leg, late, kitp, round, edits, endran, out, pub,
          call, owedfail, owedsaid, last>>

P == INSTANCE ImageBuildEndPromise

Empty == [by |-> 0, round |-> 0, marked |-> FALSE]
NoPub == [by |-> 0, round |-> 0, failed |-> FALSE, page |-> Empty, eok |-> FALSE]
NoCall == [a |-> 0, b |-> 0, h |-> 0, late |-> FALSE, by |-> "none", sees |-> FALSE]
L(k, b) == [kind |-> k, b |-> b, short |-> FALSE, owed |-> FALSE, late |-> FALSE, threw |-> FALSE,
            ok |-> FALSE, ran |-> FALSE, eok |-> FALSE]

\* The folder leg b's pages go to.
F(b) == IF Bug("shared_output") THEN 1 ELSE b

Owes(a) == life[a] \in {"inside", "waiting"}
Idle == call.by = "none"

Init ==
    /\ kit \in {"2", "3"}
    /\ watch \in BOOLEAN
    /\ cur = 0
    /\ life = [a \in Apps |-> "outside"]
    /\ wend = [a \in Apps |-> 0]
    /\ named = [a \in Apps |-> FALSE]
    /\ hooks = [b \in Builds |-> "none"]
    /\ leg = [b \in Builds |-> "none"]
    /\ late = [b \in Builds |-> FALSE]
    /\ kitp = [b \in Builds |-> "none"]
    /\ round = [b \in Builds |-> 0]
    /\ edits = 0
    /\ endran = [b \in Builds |-> "no"]
    /\ out = [b \in Builds |-> Empty]
    /\ pub = NoPub
    /\ call = NoCall
    /\ owedfail = 0
    /\ owedsaid = 0
    /\ last = L("none", 0)

\* This plugin's first `buildApp` of app build b: `open` (on Kit 2, one app build).
Open(b) ==
    /\ Idle
    /\ hooks[b] = "none"
    /\ kit = "3" \/ b = 1
    /\ IF b = 1 THEN TRUE ELSE hooks[b - 1] # "none"
    /\ hooks' = [hooks EXCEPT ![b] = "open"]
    /\ life' = [a \in Apps |-> IF a = b THEN "inside"
                              ELSE IF a = cur /\ Bug("open_ends_last") /\ life[a] = "waiting"
                              THEN "outside" ELSE life[a]]
    /\ cur' = b
    /\ last' = [L("open", b) EXCEPT !.short = Owes(cur) /\ ~Bug("short_never"), !.owed = Owes(cur)]
    /\ UNCHANGED <<kit, watch, wend, named, leg, late, kitp, round, edits, endran, out, pub, call,
                   owedfail, owedsaid>>

\* This plugin's last `buildApp` of app build b: `close`. On Kit 3 after Kit's prerender, on Kit 2
\* before the legs build. An end owed runs now.
Close(b) ==
    /\ Idle
    /\ hooks[b] = "open"
    /\ IF kit = "3" THEN kitp[b] = "prerendered" /\ round[b] = 1 ELSE leg[b] = "none"
    /\ LET a == IF Bug("close_current") THEN cur ELSE b IN
       IF life[a] = "waiting" /\ ~Bug("close_skips_owed")
       THEN /\ call' = [a |-> a, b |-> wend[a], h |-> b, late |-> FALSE, by |-> "close",
                        sees |-> FALSE]
            /\ last' = L("calling", b)
            /\ UNCHANGED <<life, hooks, kitp>>
       ELSE /\ life' = [life EXCEPT ![a] = IF life[a] = "inside" THEN "outside" ELSE "ended"]
            /\ hooks' = [hooks EXCEPT ![b] = "closed"]
            /\ kitp' = IF kit = "3" THEN [kitp EXCEPT ![b] = "closed"] ELSE kitp
            /\ last' = [L("close", b) EXCEPT !.ok = TRUE]
            /\ UNCHANGED call
    /\ UNCHANGED <<kit, watch, cur, wend, named, leg, late, round, edits, endran, out, pub, owedfail,
                   owedsaid>>

\* Leg b's bundle starts: `leg()`, then `start()`, its first round.
Start(b) ==
    /\ Idle
    /\ leg[b] = "none"
    /\ cur = b
    /\ hooks[b] = IF kit = "3" THEN "open" ELSE "closed"
    /\ leg' = [leg EXCEPT ![b] = "started"]
    /\ round' = [round EXCEPT ![b] = 1]
    /\ kitp' = [kitp EXCEPT ![b] = "started"]
    /\ endran' = [endran EXCEPT ![b] = "no"]
    /\ last' = L("start", b)
    /\ UNCHANGED <<kit, watch, cur, life, wend, named, hooks, late, edits, out, pub, call, owedfail,
                   owedsaid>>

\* This plugin's `writeBundle` of leg b: `written()`. On Kit 3 before Kit's prerender, on Kit 2
\* after it. While its app build's hooks run, the end is owed; else it runs now, late in a Kit 3
\* rebuild.
Written(b) ==
    /\ Idle
    /\ leg[b] # "none"
    /\ kitp[b] = IF kit = "2" THEN "prerendered" ELSE "started"
    /\ IF life[b] = "inside"
       THEN /\ life' = [life EXCEPT ![b] = "waiting"]
            /\ wend' = [wend EXCEPT ![b] = b]
            /\ kitp' = [kitp EXCEPT ![b] = "written"]
            /\ last' = [L("written", b) EXCEPT !.ok = TRUE]
            /\ UNCHANGED call
       ELSE LET lt == leg[b] = "rebuilding" /\ late[b] /\ ~Bug("late_never") IN
            /\ call' = [a |-> b, b |-> b, h |-> b, late |-> lt, by |-> "written",
                        sees |-> lt /\ named[b] /\ ~Bug("names_cleared_late")]
            /\ last' = L("calling", b)
            /\ UNCHANGED <<life, wend, kitp>>
    /\ UNCHANGED <<kit, watch, cur, named, hooks, leg, late, round, edits, endran, out, pub,
                   owedfail, owedsaid>>

\* Kit prerenders leg b's pages into its folder: with the run's mark, but in a late round.
Prerender(b) ==
    /\ Idle
    /\ kitp[b] = IF kit = "2" THEN "started" ELSE "written"
    /\ out' = [out EXCEPT ![F(b)] = [by |-> b, round |-> round[b],
                                     marked |-> ~(leg[b] = "rebuilding" /\ late[b])]]
    /\ kitp' = [kitp EXCEPT ![b] = "prerendered"]
    /\ last' = L("prerender", b)
    /\ UNCHANGED <<kit, watch, cur, life, wend, named, hooks, leg, late, round, edits, endran, pub,
                   call, owedfail, owedsaid>>

\* Kit 2: another plugin's `writeBundle` fails after Kit's prerender, before this plugin's. Under
\* watch its pages that still hold the mark are removed.
OtherFails ==
    /\ Idle
    /\ kit = "2"
    /\ kitp[1] = "prerendered"
    /\ kitp' = [kitp EXCEPT ![1] = "failed"]
    /\ out' = IF watch /\ ~Bug("other_write_unheard") /\ out[F(1)].by = 1 /\ out[F(1)].marked
              THEN [out EXCEPT ![F(1)] = Empty] ELSE out
    /\ last' = L("other", 1)
    /\ UNCHANGED <<kit, watch, cur, life, wend, named, hooks, leg, late, round, edits, endran, pub,
                   call, owedfail, owedsaid>>

\* Leg b's round fails to compile, before it is written.
CompileFails(b) ==
    /\ Idle
    /\ kitp[b] = "started"
    /\ kitp' = [kitp EXCEPT ![b] = "failed"]
    /\ last' = L("compile", b)
    /\ UNCHANGED <<kit, watch, cur, life, wend, named, hooks, leg, late, round, edits, endran, out,
                   pub, call, owedfail, owedsaid>>

\* Kit's adapter publishes leg b's folder: on Kit 3 once the last hook resolved (or a late round
\* prerendered), on Kit 2 in `closeBundle`, however the write ended.
Adapt(b) ==
    /\ Idle
    /\ IF kit = "2" THEN kitp[b] \in {"written", "failed"}
       ELSE kitp[b] = "closed" \/ (round[b] > 1 /\ kitp[b] = "prerendered")
    /\ pub' = [by |-> b, round |-> round[b], failed |-> kitp[b] = "failed", page |-> out[F(b)],
               eok |-> endran[b] = "ok"]
    /\ kitp' = [kitp EXCEPT ![b] = "adapted"]
    /\ last' = L("adapt", b)
    /\ UNCHANGED <<kit, watch, cur, life, wend, named, hooks, leg, late, round, edits, endran, out,
                   call, owedfail, owedsaid>>

\* Under watch, an edit rebuilds leg b: `start()` again. An end its app build still owes runs
\* first; past the hooks of a Kit 2 build, the rebuild is not late.
Edit(b) ==
    /\ Idle
    /\ watch
    /\ edits < MaxEdits
    /\ leg[b] # "none"
    /\ kitp[b] \in IF kit = "2" THEN {"adapted"} ELSE {"written", "prerendered", "failed", "adapted"}
    /\ edits' = edits + 1
    /\ round' = [round EXCEPT ![b] = round[b] + 1]
    /\ endran' = [endran EXCEPT ![b] = "no"]
    /\ IF life[b] = "waiting" /\ ~Bug("restart_skips_owed")
       THEN /\ call' = [a |-> b, b |-> wend[b], h |-> b, late |-> FALSE, by |-> "restart",
                        sees |-> FALSE]
            /\ last' = L("calling", b)
            /\ UNCHANGED <<life, leg, late, kitp>>
       ELSE LET lt == life[b] # "outside" \/ Bug("kit2_late") IN
            /\ life' = [life EXCEPT ![b] = IF life[b] = "inside" THEN "ended" ELSE life[b]]
            /\ leg' = [leg EXCEPT ![b] = "rebuilding"]
            /\ late' = [late EXCEPT ![b] = lt]
            /\ kitp' = [kitp EXCEPT ![b] = "started"]
            /\ last' = [L("start", b) EXCEPT !.late = lt]
            /\ UNCHANGED call
    /\ UNCHANGED <<kit, watch, cur, wend, named, hooks, out, pub, owedfail, owedsaid>>

App ==
    \/ \E b \in Builds : Open(b)
    \/ \E b \in Builds : Close(b)
    \/ \E b \in Builds : Start(b)
    \/ \E b \in Builds : Written(b)
    \/ \E b \in Builds : Prerender(b)
    \/ OtherFails
    \/ \E b \in Builds : CompileFails(b)
    \/ \E b \in Builds : Adapt(b)
    \/ \E b \in Builds : Edit(b)

\* The end out returns (o = "ok") or throws, and the hook that called it settles. Returning, it
\* points its leg's pages at the files; throwing under watch, it removes those still marked. Either
\* way it named its files.
Pages(o) ==
    LET f == F(call.b) IN
    IF out[f].by = call.b /\ out[f].marked /\ ~call.late
    THEN [out EXCEPT ![f] = IF o = "ok" THEN [out[f] EXCEPT !.marked = FALSE]
                            ELSE IF watch THEN Empty ELSE out[f]]
    ELSE out

Lands(o) ==
    /\ ~Idle
    /\ LET a == call.a
           h == call.h
           fail == o = "fail" IN
       IF call.by = "close" /\ Bug("close_never_settles")
       THEN UNCHANGED vars
       ELSE
       /\ out' = Pages(o)
       /\ named' = [named EXCEPT ![a] = TRUE]
       /\ call' = NoCall
       /\ CASE call.by = "close" ->
               /\ life' = [life EXCEPT ![a] = "ended"]
               /\ hooks' = [hooks EXCEPT ![h] = IF fail /\ ~Bug("failure_swallowed")
                                                THEN "failed" ELSE "closed"]
               /\ kitp' = [kitp EXCEPT ![h] = IF fail /\ ~Bug("failure_swallowed")
                                              THEN "failed" ELSE "closed"]
               /\ endran' = [endran EXCEPT ![call.b] = o]
               /\ last' = [L("close", h) EXCEPT !.ran = TRUE,
                                                !.ok = ~fail \/ Bug("failure_swallowed"),
                                                !.eok = ~fail]
               /\ UNCHANGED <<leg, late, owedfail, owedsaid>>
            [] call.by = "restart" ->
               /\ life' = [life EXCEPT ![a] = "ended"]
               /\ owedfail' = IF fail THEN owedfail + 1 ELSE owedfail
               /\ owedsaid' = IF fail /\ ~Bug("owed_failure_unsaid") THEN owedsaid + 1 ELSE owedsaid
               /\ IF fail /\ Bug("restart_failure_throws")
                  THEN /\ kitp' = [kitp EXCEPT ![h] = "failed"]
                       /\ last' = [L("start", h) EXCEPT !.threw = TRUE]
                       /\ UNCHANGED <<leg, late>>
                  ELSE /\ leg' = [leg EXCEPT ![h] = "rebuilding"]
                       /\ late' = [late EXCEPT ![h] = TRUE]
                       /\ kitp' = [kitp EXCEPT ![h] = "started"]
                       /\ last' = [L("start", h) EXCEPT !.late = TRUE, !.eok = ~fail]
               /\ UNCHANGED <<hooks, endran>>
            [] OTHER ->
               /\ kitp' = [kitp EXCEPT ![h] = IF fail THEN "failed" ELSE "written"]
               /\ endran' = [endran EXCEPT ![call.b] = o]
               /\ last' = [L("written", h) EXCEPT !.ok = ~fail, !.ran = TRUE, !.eok = ~fail]
               /\ UNCHANGED <<life, hooks, leg, late, owedfail, owedsaid>>
       /\ UNCHANGED <<kit, watch, cur, wend, round, edits, pub>>

\* What is owed: the end out returns or throws, and its hook settles.
Owers == {"end"}
Busy(o) == P!Running(call.by)
OwedBy(o) == \E x \in Outcomes : Lands(x)

Published == pub.by # 0

EndsBeforePublish == P!EndsBeforePublish(Published, pub.failed, pub.eok)
ShipsNoMissing == P!ShipsNoMissing(Published, pub.page.marked, pub.failed)
NoLaterPublish ==
    P!NoLaterPublish(Published, pub.page.marked,
                     pub.page.by = pub.by /\ pub.page.round = pub.round)
NoHookEndsAnother ==
    [][\A a \in Apps : P!NoHookEndsAnother(life'[a] # life[a], a = last'.b)]_vars
FailsLastHook == P!FailsLastHook(last.kind = "close" /\ last.ran, last.ok, last.eok)
NoneOwedOnRebuild ==
    \A b \in Builds : P!NoneOwedOnRebuild(leg[b] = "rebuilding" /\ Idle, life[b] = "waiting")
OwedFailureSaid == P!OwedFailureSaid(owedfail, owedsaid)
RebuildGoesOn == P!RebuildGoesOn(last.kind = "start", last.threw)
LateOnlyRebuild ==
    ~Idle => P!LateOnlyRebuild(call.late, call.by = "written" /\ leg[call.b] = "rebuilding"
                                          /\ kit = "3")
NamesFound == ~Idle => P!NamesFound(call.late, call.sees, named[call.a])
ToldShort == P!ToldShort(last.kind = "open", last.short, last.owed)
EndReturns == P!Running(call.by) ~> P!Settled(call.by)
====

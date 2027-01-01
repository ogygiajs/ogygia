---- MODULE ContentCollection ----
\* A content collection over a live source (packages/content/src/collection-base.ts: `Collection`,
\* its life, its start, the source's init and the live connection it follows), and the dev server
\* replacing it when its module runs again (`defining()`), with the module keeping it and reading it
\* again.
\*
\* A collection is idle until a full read (`refs()`, `ready()`). The read starts a visit to running:
\* its start awaits the source's init (one flight for the collection, a failure never kept), then,
\* while the visit is the collection's, subscribes (`live()`, its first pull out at once) and reads
\* the source in full (`refs()`), the version it reads taken as the read is called. A start that
\* fails is not kept: the next read starts it again, on the same connection. Once its first read
\* landed, the visit follows the connection: a change the pull answers is read again in full, a
\* dropped connection is said (`content_live_source_failed`) and opened again after a wait (the
\* visit's timer), reading in full again; a read again that fails is said and waits again; an
\* iterable that ends stops the following. A newer run of the module replaces the collection: the
\* visit ends, its connection closes and its timer is cleared. Read again, it starts a new visit.
\*
\* The source is app code: init and each read return or throw. Changes come one at a time, folded
\* while none is pulled (the pull answers once for every change since the last one). A read writes
\* the catalog only while no newer visit started (with stale_lands, every read writes it, #2917),
\* and a read waiting on a visit's start waits on the newer visit's once one started (the rig's
\* readers follow it).
\*
\* Not modelled: a change read (`#apply`) that fails (its JSDoc: reported, and the change waits for
\* the next one; here a change read always lands), changes by id (`#reloadIds`: the same loop, one
\* `get` per id), an entry its schema refuses (the first read strict, a live one lenient, each entry
\* alike; lifecycle.test.ts), a `live()` that throws as it is called (a pull that failed: a drop),
\* readers joining a start in flight (the start is a `flights()`; Flights models the primitive), the
\* graph, relations and backlinks, `get(id)` on a collection with no graph (it reads one entry with
\* no catalog), a source with no `live()` (nothing to follow), the backoff's waits (one wait stands
\* for each), and the content plugin's file watcher (packages/content/src/vite/hmr.ts), which here
\* is the module running again.
EXTENDS Prelude, Planted

CONSTANTS MaxVisits, MaxEdits, MaxFaults, MaxFails

Visits == 1..MaxVisits
Reads == {"first", "plain", "again", "apply"}

\* life: "idle", "running", "disposed". visit: the visits to running so far, the last one the
\* collection's. init: the source's init ("none", "out", "ok"; "failed" kept by a planted bug only).
\* inits: inits that returned. st: each visit's start ("none", "init": waiting on init, "read": its
\* first read out, "ok"; "failed" kept by a planted bug only). fw: each visit's read and loop
\* ("none", "first": the first read, subscribed, "plain": the first read of a visit already over,
\* "again": a read after a drop, "apply": a change read, "listen": waiting on the pull). ver: the
\* version each visit's read reads. cat: the version the catalog holds (0: none read). src: the
\* source's version. conn: the live connection held ("none", "open", "dropped": its pull failed,
\* "ended": the iterable ended, each until the loop takes it). pend: the pull answered a change not yet taken. timer: each visit's retry
\* wait. endv: the visit whose iterable ended. said: `content_live_source_failed`s; seen: drops and
\* failed reads again taken. faults: drops and ends; fails: init and reads that threw. refusals: reads
\* a kept failure refused (a planted bug only).
VARIABLES life, visit, init, inits, st, fw, ver, cat, src, conn, pend, timer, endv, said, seen,
          faults, fails, refusals

vars == <<life, visit, init, inits, st, fw, ver, cat, src, conn, pend, timer, endv, said, seen,
          faults, fails, refusals>>

P == INSTANCE ContentCollectionPromise

Init ==
    /\ life = "idle"
    /\ visit = 0
    /\ init = "none"
    /\ inits = 0
    /\ st = [v \in Visits |-> "none"]
    /\ fw = [v \in Visits |-> "none"]
    /\ ver = [v \in Visits |-> 0]
    /\ cat = 0
    /\ src = 1
    /\ conn = "none"
    /\ pend = FALSE
    /\ timer = [v \in Visits |-> FALSE]
    /\ endv = 0
    /\ said = 0
    /\ seen = 0
    /\ faults = 0
    /\ fails = 0
    /\ refusals = 0

\* Visit v is the collection's, and it runs.
Following(v) == life = "running" /\ visit = v

\* The connection held (open, dropped or ended, its pull not yet taken), or a new one.
Connect(c) == IF c = "none" THEN "open" ELSE c

\* What a failed start leaves (with start_failure_kept, the failure, kept).
Failed == IF Bug("start_failure_kept") THEN "failed" ELSE "none"

\* A kept failure refuses a read, once.
Refuse ==
    /\ refusals = 0
    /\ refusals' = 1
    /\ UNCHANGED <<init, inits, st, fw, ver, cat, src, conn, pend, timer, endv, said, seen, faults,
                   fails>>

\* Visit n starts: on the init kept, its first read, subscribed first (with late_subscribe, once the
\* read lands; with init_each_start, init runs again); else it waits on init, which starts if none
\* is out.
Start(n) ==
    IF init = "ok" /\ ~Bug("init_each_start")
    THEN /\ st' = [st EXCEPT ![n] = "read"]
         /\ fw' = [fw EXCEPT ![n] = "first"]
         /\ ver' = [ver EXCEPT ![n] = src]
         /\ conn' = IF Bug("late_subscribe") THEN conn ELSE Connect(conn)
         /\ UNCHANGED <<init, inits, cat, src, pend, timer, endv, said, seen, faults, fails,
                        refusals>>
    ELSE IF init = "failed"
    THEN Refuse
    ELSE /\ st' = [st EXCEPT ![n] = "init"]
         /\ init' = "out"
         /\ UNCHANGED <<inits, fw, ver, cat, src, conn, pend, timer, endv, said, seen, faults, fails,
                        refusals>>

\* A full read: a collection not running starts a new visit; one whose start failed starts it again.
Read ==
    IF life = "running"
    THEN /\ st[visit] \in {"none", "failed"}
         /\ UNCHANGED <<life, visit>>
         /\ IF st[visit] = "failed" THEN Refuse ELSE Start(visit)
    ELSE /\ visit < MaxVisits
         /\ life' = "running"
         /\ visit' = visit + 1
         /\ Start(visit + 1)

\* A newer run of the module replaces it: the visit ends, its connection closes, its timer clears,
\* and its loop stops (with dispose_keeps_connection, the connection stays open; with
\* dispose_keeps_retry, the timer stays). Only a visit before the last: a module's run ends only the
\* collections it built, so one read again after it was replaced is never replaced again.
Dispose ==
    /\ life = "running"
    /\ visit < MaxVisits
    /\ life' = "disposed"
    /\ conn' = IF Bug("dispose_keeps_connection") THEN conn ELSE "none"
    /\ pend' = IF Bug("dispose_keeps_connection") THEN pend ELSE FALSE
    /\ timer' = IF Bug("dispose_keeps_retry") THEN timer ELSE [v \in Visits |-> FALSE]
    /\ fw' = [v \in Visits |-> IF fw[v] = "listen" THEN "none" ELSE fw[v]]
    /\ UNCHANGED <<visit, init, inits, st, ver, cat, src, endv, said, seen, faults, fails, refusals>>

\* The source changes: an open connection's pull answers it.
Edit ==
    /\ src <= MaxEdits
    /\ src' = src + 1
    /\ pend' = (pend \/ conn = "open")
    /\ UNCHANGED <<life, visit, init, inits, st, fw, ver, cat, conn, timer, endv, said, seen, faults,
                   fails, refusals>>

\* The connection drops: its pull fails.
Drop ==
    /\ conn = "open"
    /\ ~pend
    /\ faults < MaxFaults
    /\ conn' = "dropped"
    /\ faults' = faults + 1
    /\ UNCHANGED <<life, visit, init, inits, st, fw, ver, cat, src, pend, timer, endv, said, seen,
                   fails, refusals>>

\* The iterable ends: its pull answers done.
End ==
    /\ conn = "open"
    /\ ~pend
    /\ faults < MaxFaults
    /\ conn' = "ended"
    /\ faults' = faults + 1
    /\ UNCHANGED <<life, visit, init, inits, st, fw, ver, cat, src, pend, timer, endv, said, seen,
                   fails, refusals>>

App ==
    \/ Read
    \/ Dispose
    \/ Edit
    \/ Drop
    \/ End

\* The source's init returns (ok) or throws: each start waiting on it reads, subscribed first while
\* its visit is the collection's, or fails (with init_failure_kept, the failure is kept; with
\* init_failure_hangs, the starts wait on for ever).
InitLands(ok) ==
    LET waiting == {v \in Visits : st[v] = "init"}
        follows == {v \in waiting : Following(v)}
    IN
    /\ init = "out"
    /\ ok \/ fails < MaxFails
    /\ fails' = IF ok THEN fails ELSE fails + 1
    /\ IF ok
       THEN /\ init' = "ok"
            /\ inits' = inits + 1
            /\ st' = [v \in Visits |-> IF v \in waiting THEN "read" ELSE st[v]]
            /\ fw' = [v \in Visits |-> IF v \in follows THEN "first"
                                       ELSE IF v \in waiting THEN "plain" ELSE fw[v]]
            /\ ver' = [v \in Visits |-> IF v \in waiting THEN src ELSE ver[v]]
            /\ conn' = IF follows # {} /\ ~Bug("late_subscribe") THEN Connect(conn) ELSE conn
       ELSE /\ init' = IF Bug("init_failure_kept") THEN "failed" ELSE "none"
            /\ st' = [v \in Visits |-> IF v \in waiting /\ ~Bug("init_failure_hangs") THEN Failed
                                       ELSE st[v]]
            /\ UNCHANGED <<inits, fw, ver, conn>>
    /\ UNCHANGED <<life, visit, cat, src, pend, timer, endv, said, seen, faults, refusals>>

\* Visit v's read returns (ok) or throws. One that returns writes the catalog while no newer visit
\* started (with stale_lands, always). A first read settles the start; then, while the visit is the
\* collection's, the loop waits on the pull. A read again that throws is said and waits again (with
\* gives_up, it stops). A change read never throws (not modelled).
Lands(v, ok) ==
    LET kind == fw[v]
        live == Following(v)
        failed_again == ~ok /\ kind = "again" /\ live
    IN
    /\ kind \in Reads
    /\ ok \/ (fails < MaxFails /\ kind # "apply")
    /\ fails' = IF ok THEN fails ELSE fails + 1
    /\ cat' = IF ok /\ (v = visit \/ Bug("stale_lands")) THEN ver[v] ELSE cat
    /\ st' = IF kind \in {"first", "plain"}
             THEN [st EXCEPT ![v] = IF ok THEN "ok" ELSE Failed]
             ELSE st
    /\ fw' = [fw EXCEPT ![v] = IF ok /\ live /\ kind # "plain" THEN "listen" ELSE "none"]
    /\ timer' = IF failed_again /\ ~Bug("gives_up") THEN [timer EXCEPT ![v] = TRUE] ELSE timer
    /\ seen' = IF failed_again THEN seen + 1 ELSE seen
    /\ said' = IF failed_again /\ ~Bug("drop_unsaid") THEN said + 1 ELSE said
    /\ conn' = IF ok /\ live /\ kind = "first" /\ Bug("late_subscribe") THEN Connect(conn) ELSE conn
    /\ UNCHANGED <<life, visit, init, inits, ver, src, pend, endv, faults, refusals>>

\* Visit v's loop takes what the pull answered: a change is read again in full (with
\* change_ignored, it is not); a drop is said and waits to open again (with drop_unsaid, unsaid); an
\* end stops the following (with end_reconnects, it waits to open again as a drop does).
Listen(v) ==
    /\ fw[v] = "listen"
    /\ \/ /\ pend
          /\ pend' = FALSE
          /\ fw' = IF Bug("change_ignored") THEN fw ELSE [fw EXCEPT ![v] = "apply"]
          /\ ver' = IF Bug("change_ignored") THEN ver ELSE [ver EXCEPT ![v] = src]
          /\ UNCHANGED <<conn, timer, endv, said, seen>>
       \/ /\ conn = "dropped"
          /\ conn' = "none"
          /\ fw' = [fw EXCEPT ![v] = "none"]
          /\ timer' = [timer EXCEPT ![v] = TRUE]
          /\ seen' = seen + 1
          /\ said' = IF Bug("drop_unsaid") THEN said ELSE said + 1
          /\ UNCHANGED <<ver, pend, endv>>
       \/ /\ conn = "ended"
          /\ fw' = [fw EXCEPT ![v] = "none"]
          /\ endv' = v
          /\ conn' = "none"
          /\ timer' = IF Bug("end_reconnects") THEN [timer EXCEPT ![v] = TRUE] ELSE timer
          /\ UNCHANGED <<ver, pend, said, seen>>
    /\ UNCHANGED <<life, visit, init, inits, st, cat, src, faults, fails, refusals>>

\* Visit v's retry wait ends: the connection opens again and the source is read again in full (with
\* no_reread_on_reconnect, it only listens; with retry_never_fires, the wait never ends).
Fires(v) ==
    /\ timer[v]
    /\ ~Bug("retry_never_fires")
    /\ timer' = [timer EXCEPT ![v] = FALSE]
    /\ IF Following(v)
       THEN /\ conn' = Connect(conn)
            /\ fw' = [fw EXCEPT ![v] = IF Bug("no_reread_on_reconnect") THEN "listen" ELSE "again"]
            /\ ver' = IF Bug("no_reread_on_reconnect") THEN ver ELSE [ver EXCEPT ![v] = src]
       ELSE UNCHANGED <<conn, fw, ver>>
    /\ UNCHANGED <<life, visit, init, inits, st, cat, src, pend, endv, said, seen, faults, fails,
                   refusals>>

\* Each visit is owed what it started: the init it waits on returns, its read lands, its loop takes
\* what the pull answered, its retry wait ends, and, while it follows its source, its catalog
\* catches up.
Owers == Visits
Busy(v) ==
    \/ Following(v) /\ st[v] = "ok" /\ endv # v /\ cat # src
    \/ st[v] = "init"
    \/ fw[v] \in Reads
    \/ fw[v] = "listen" /\ (pend \/ conn \in {"dropped", "ended"})
    \/ timer[v]
OwedBy(v) ==
    \/ st[v] = "init" /\ \E ok \in BOOLEAN : InitLands(ok)
    \/ \E ok \in BOOLEAN : Lands(v, ok)
    \/ Listen(v)
    \/ Fires(v)

\* The collection follows its source: it runs, its visit's start succeeded, and its iterable has not
\* ended.
Followed == life = "running" /\ st[visit] = "ok" /\ endv # visit

RunsOnce == P!RunsOnce(inits)
NeverKept == P!NeverKept(init) /\ \A v \in Visits : P!NeverKept(st[v])
SubscribedFirst ==
    \A v \in Visits : P!SubscribedFirst(fw[v] = "first" /\ Following(v), conn # "none")
DropSaid == P!DropSaid(said, seen)
EndStops ==
    life = "running" => P!EndStops(endv = visit, timer[visit], conn \in {"open", "dropped"})
ClosesOnReplace ==
    P!ClosesOnReplace(life = "disposed", conn \in {"open", "dropped"}, \E v \in Visits : timer[v])
NeverBack == [][P!NeverBack(cat, cat')]_vars
CatchesUp == P!Behind(Followed, cat, src) ~> P!Caught(Followed, cat, src)
ReadSettles == \A v \in Visits : P!Loading(st[v]) ~> P!Answered(st[v])
====

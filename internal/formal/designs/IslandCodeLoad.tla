---- MODULE IslandCodeLoad ----
\* How the page loads an island's code (packages/core/src/runtime/entry-locations.ts: import_entry,
\* load_entry, recover_location, is_gone and the current build's map; import-again.ts: import_file,
\* its flights of each file, import_again and the import-again machine, read from its generated
\* module). RegionWake takes the whole load as one step of the network's; this design is that step.
\* DeployThaw is a producer's own deploy, told to its peers; here the page outlived its build.
\*
\* The page came from build 1: each island of one entry knows its file there (file 1). The app
\* asks for the entry's code (an island wakes, first or again after it failed), and a deploy may
\* make build 2 current (the app's world), keeping build 1's files or not. Each file has one load
\* out at a time, which every island asking for it joins; once a load lands, every later ask is
\* answered by it. A file's first load imports its own URL; once that failed, each load asks under
\* a fresh URL (`og-retry`), since the browser keeps a failed URL failed for the life of the page.
\* A load whose own URL got no response (a dropped download) asks once more at once. A download
\* lands (the network's step): the module comes and runs; or it fails, dropped (no response), gone
\* (404), or with its file come and a file it imports failed (a dependency's failure, which the
\* browser keeps: every later download of that file fails the same way). A retry whose own file
\* came and still failed leaves the file stuck, said once per page as needing a reload.
\*
\* An island whose file 1 failed reads the current build's map (one read out at a time, shared,
\* and a map read is kept), then asks whether file 1 is gone (a HEAD of its own). A map that names
\* file 1 and a file 1 that is gone is a map a cache kept from before the deploy: it is let go and
\* read again after a wait, up to the rollover's rounds. A map that names the current build's file
\* (file 2) loads that once file 1 is gone; while file 1 is there, its failure stands.
\*
\* Not modelled: the browser saying it is offline (the failure stands at once), an entry with no
\* known file (the page's build map), a map that does not name the entry, a timing entry that lands
\* after its import failed (Firefox) or never (WebKit, and the status asked of the server), a
\* module that throws as it runs (RegionWake's), the wake's own tries after a failed load
\* (`region_fetch`, core.ts: here the app may ask again), and a second deploy.
EXTENDS Prelude, Planted

CONSTANTS N, MaxAsks, Rounds

Islands == 1..N
Files == {1, 2}

Load == INSTANCE Machine_core_import_again_import_again WITH state <- "fresh", stopped <- FALSE

\* dep: no deploy yet, or build 2 current with build 1's files kept or gone. pl: what each file's
\* own URL got (none asked yet, dropped, gone, or it came). ld: each file's loader (the machine).
\* att: its last retry's mark. fl: its load out (none, the first of a load, or the one it asks
\* again). broken: a file it imports failed. ev: how often its module ran. mp: a map read out. mk:
\* the map kept (none, naming file 1, naming file 2). ph: each island's ask. rd: its round of the
\* rollover. seen: the file its last map read named. hurt: something its ask waited on failed it.
\* said: reloads said. asks: asks made. reused: a retry asked under a URL asked before. lost: a
\* map read out was thrown away under the islands waiting on it.
VARIABLES dep, pl, ld, att, fl, broken, ev, mp, mk, ph, rd, seen, hurt, said, asks, reused, lost

vars == <<dep, pl, ld, att, fl, broken, ev, mp, mk, ph, rd, seen, hurt, said, asks, reused, lost>>

P == INSTANCE IslandCodeLoadPromise

\* An island waiting: on file 1's load, the map, its HEAD, its wait between rounds, file 2's load.
Waiting == {"own", "map", "head", "pause", "cur"}

Init ==
    /\ dep = "none"
    /\ pl = [f \in Files |-> "none"]
    /\ ld = [f \in Files |-> Load!Initial]
    /\ att = [f \in Files |-> 0]
    /\ fl = [f \in Files |-> "none"]
    /\ broken = [f \in Files |-> FALSE]
    /\ ev = [f \in Files |-> 0]
    /\ mp = "none"
    /\ mk = "none"
    /\ ph = [i \in Islands |-> "idle"]
    /\ rd = [i \in Islands |-> 1]
    /\ seen = [i \in Islands |-> "none"]
    /\ hurt = [i \in Islands |-> FALSE]
    /\ said = 0
    /\ asks = 0
    /\ reused = FALSE
    /\ lost = FALSE

\* Every move of a loader is along an arrow of its machine.
Arrows == \A f \in Files : ld'[f] # ld[f] => ld'[f] \in Load!Steps[ld[f]]

\* What a step changes of the islands, the loads out and the map read out, as one record.
Now == [ph |-> ph, seen |-> seen, hurt |-> hurt, rd |-> rd, fl |-> fl, att |-> att, mp |-> mp,
        reused |-> reused]

Apply(r) ==
    /\ ph' = r.ph
    /\ seen' = r.seen
    /\ hurt' = r.hurt
    /\ rd' = r.rd
    /\ fl' = r.fl
    /\ att' = r.att
    /\ mp' = r.mp
    /\ reused' = r.reused

SetPh(r, S, p) == [r EXCEPT !.ph = [i \in Islands |-> IF i \in S THEN p ELSE r.ph[i]]]
Hurt(r, S) == [r EXCEPT !.hurt = [i \in Islands |-> r.hurt[i] \/ i \in S]]

\* A retry's mark: one past the last, so its URL is one the browser has not seen.
NextAtt(a) == IF Bug("attempt_reused") /\ a > 0 THEN a ELSE a + 1

\* f's load asks under a fresh URL (`load` is `first` or `again`).
Retry(r, f, load) ==
    [r EXCEPT !.fl[f] = load, !.att[f] = NextAtt(r.att[f]),
              !.reused = r.reused \/ NextAtt(r.att[f]) <= r.att[f]]

\* A load of f starts: its own URL while nothing failed, else a fresh one.
StartLoad(r, f) == IF ld[f] = "fresh" THEN [r EXCEPT !.fl[f] = "first"] ELSE Retry(r, f, "first")

\* Islands S ask for file 2: answered by its load that landed, join the one out, fail at once on a
\* stuck file, or start one.
Join2(r, S) ==
    CASE ld[2] = "loaded" -> SetPh(r, S, "woke2")
      [] r.fl[2] # "none" -> SetPh(r, S, "cur")
      [] ld[2] = "stuck" -> SetPh(Hurt(r, S), S, "failed")
      [] OTHER -> SetPh(StartLoad(r, 2), S, "cur")

\* Islands S read map m (it names file 1, "old", or file 2, "new"): either way they ask whether
\* file 1 is gone, before they leave it. A map that names file 1 after the deploy is a cache's
\* (the network's, or the one the page kept from before it).
Use(r, S, m) ==
    LET r1 == IF m = "old" /\ dep # "none" THEN Hurt(r, S) ELSE r
        r2 == [r1 EXCEPT !.seen = [i \in Islands |-> IF i \in S THEN m ELSE r1.seen[i]]] IN
    IF m = "new" /\ Bug("jumps_without_gone") THEN Join2(r2, S) ELSE SetPh(r2, S, "head")

\* Islands S recover from file 1's failure (a round of the rollover): the map kept, else a read.
Recover(r, S) ==
    IF mk # "none" THEN Use(r, S, mk) ELSE SetPh([r EXCEPT !.mp = "out"], S, "map")

\* Islands S ask for file 1: answered by its load that landed, join the one out, recover at once
\* from a stuck file, or start one.
Join1(r, S) ==
    CASE ld[1] = "loaded" -> SetPh(r, S, "woke1")
      [] r.fl[1] # "none" -> SetPh(r, S, "own")
      [] ld[1] = "stuck" -> Recover(Hurt(r, S), S)
      [] OTHER -> SetPh(StartLoad(r, 1), S, "own")

\* Island i asks for the entry's code: its wake, first or again after it failed.
Asks(i) ==
    /\ ph[i] \in {"idle", "failed"}
    /\ asks < MaxAsks
    /\ asks' = asks + 1
    /\ Apply(Join1([Now EXCEPT !.hurt[i] = FALSE, !.rd[i] = 1, !.seen[i] = "none"], {i}))
    /\ UNCHANGED <<dep, pl, ld, broken, ev, mk, said, lost>>

\* A deploy makes build 2 current, keeping build 1's files or not.
Deploys(k) ==
    /\ dep = "none"
    /\ dep' = k
    /\ UNCHANGED <<pl, ld, att, fl, broken, ev, mp, mk, ph, rd, seen, hurt, said, asks, reused,
                   lost>>

App ==
    \/ \E i \in Islands : Asks(i)
    \/ \E k \in {"kept", "gone"} : Deploys(k)

\* The island's file of f and the islands waiting on its load.
WaitOf(f) == IF f = 1 THEN "own" ELSE "cur"
WokeOf(f) == IF f = 1 THEN "woke1" ELSE "woke2"
There(f) == f = 2 \/ dep # "gone"

\* f's download out lands: its module comes and runs; or it fails, dropped (no response), gone (the
\* server answered 404), or broken (its file came, a file it imports failed). A first load fails
\* into `failed`; a retry whose own file came is stuck (said once per page); a load whose own URL
\* got no response asks once more; else the load fails, and the islands waiting on file 1 recover
\* (on file 2, fail).
Lands(f, o) ==
    /\ fl[f] # "none"
    /\ CASE o = "ok" -> There(f) /\ ~broken[f]
         [] o = "gone" -> ~There(f)
         [] o = "dep" -> There(f)
         [] OTHER -> TRUE
    /\ LET plain == ld[f] = "fresh"
           W == {i \in Islands : ph[i] = WaitOf(f)}
       IN IF o = "ok"
          THEN /\ ld' = [ld EXCEPT ![f] = "loaded"]
               /\ ev' = [ev EXCEPT ![f] = ev[f] + 1]
               /\ pl' = IF plain THEN [pl EXCEPT ![f] = "came"] ELSE pl
               /\ Apply(SetPh([Now EXCEPT !.fl[f] = "none"], W, WokeOf(f)))
               /\ UNCHANGED <<broken, said>>
          ELSE LET heard == IF o = "drop" THEN "drop" ELSE IF o = "gone" THEN "gone" ELSE "came"
                   pl2 == IF plain THEN [pl EXCEPT ![f] = heard] ELSE pl
                   stuck == ~plain /\ (o = "dep" \/ (Bug("gone_reads_stuck") /\ o = "gone"))
                   r1 == IF o \in {"drop", "dep"} THEN Hurt(Now, W) ELSE Now
                   r2 == [r1 EXCEPT !.fl[f] = "none"]
               IN /\ ld' = [ld EXCEPT ![f] = IF stuck THEN "stuck" ELSE "failed"]
                  /\ pl' = pl2
                  /\ broken' = [broken EXCEPT ![f] = broken[f] \/ o = "dep"]
                  /\ said' = IF stuck /\ (said = 0 \/ Bug("reload_said_each")) THEN said + 1
                             ELSE said
                  /\ UNCHANGED ev
                  /\ IF fl[f] = "first" /\ pl2[f] = "drop" /\ ~stuck
                     THEN Apply(Retry(r1, f, "again"))
                     ELSE IF f = 2 \/ (Bug("gone_not_recovered") /\ o = "gone")
                     THEN Apply(SetPh(r2, W, "failed"))
                     ELSE Apply(Recover(r2, W))
    /\ UNCHANGED <<dep, mk, asks, lost>>
    /\ Arrows

\* The map read lands: unreadable (each island waits for its next round, or fails in its last),
\* naming file 1 (before the deploy, or kept by a cache after it), or naming file 2.
MapLands(o) ==
    /\ mp = "out"
    /\ o = "new" => dep # "none"
    /\ LET W == {i \in Islands : ph[i] = "map"}
           r0 == [Now EXCEPT !.mp = "none"]
       IN IF o = "none"
          THEN LET r1 == [Hurt(r0, W) EXCEPT !.seen = [i \in Islands |->
                             IF i \in W THEN "none" ELSE seen[i]]]
                   more == {i \in W : rd[i] < Rounds \/ Bug("last_round_waits")}
               IN /\ mk' = "none"
                  /\ Apply(SetPh(SetPh(r1, more, "pause"), W \ more, "failed"))
          ELSE /\ mk' = o
               /\ Apply(Use(r0, W, o))
    /\ UNCHANGED <<dep, pl, ld, broken, ev, said, asks, lost>>

\* Island i's HEAD of file 1 lands: there, gone (404), or no answer (not gone). Gone with a map that
\* names file 1, the map is let go and read again next round (or, in its last, the failure stands);
\* gone with one that names file 2, it loads that. Else file 1's failure stands. Letting the map
\* go lets the map kept go, never a read out that other islands wait on.
HeadLands(i, o) ==
    /\ ph[i] = "head"
    /\ CASE o = "gone" -> dep = "gone"
         [] o = "there" -> dep # "gone"
         [] OTHER -> TRUE
    /\ LET r0 == IF o = "drop" THEN Hurt(Now, {i}) ELSE Now IN
       IF o = "gone" /\ seen[i] = "old"
       THEN LET cut == IF Bug("head_drops_read") /\ mp = "out"
                       THEN {j \in Islands : ph[j] = "map"} ELSE {}
                more == {j \in cut : rd[j] < Rounds}
                r1 == [r0 EXCEPT !.mp = IF cut # {} THEN "none" ELSE r0.mp,
                                 !.seen = [j \in Islands |-> IF j \in cut THEN "none" ELSE r0.seen[j]]]
                r2 == SetPh(SetPh(r1, more, "pause"), cut \ more, "failed")
            IN /\ mk' = "none"
               /\ lost' = (lost \/ cut # {})
               /\ Apply(SetPh(r2, {i}, IF rd[i] < Rounds THEN "pause" ELSE "failed"))
       ELSE IF o = "gone"
       THEN /\ Apply(Join2(r0, {i}))
            /\ UNCHANGED <<mk, lost>>
       ELSE /\ Apply(SetPh(r0, {i}, "failed"))
            /\ UNCHANGED <<mk, lost>>
    /\ UNCHANGED <<dep, pl, ld, broken, ev, said, asks>>

\* Island i's wait between rounds ends: its next round reads the map kept, or reads it.
PauseEnds(i) ==
    /\ ph[i] = "pause"
    /\ Apply(Recover([Now EXCEPT !.rd[i] = IF rd[i] < Rounds THEN rd[i] + 1 ELSE rd[i]], {i}))
    /\ UNCHANGED <<dep, pl, ld, broken, ev, mk, said, asks, lost>>

\* What is owed: each island waiting gets its answer. The network lands what it waits on (its
\* file's load, the map read, its HEAD), and its wait between rounds ends.
Owers == Islands
Busy(i) == ph[i] \in Waiting
OwedBy(i) ==
    \/ ph[i] = "own" /\ \E o \in {"ok", "drop", "gone", "dep"} : Lands(1, o)
    \/ ph[i] = "cur" /\ \E o \in {"ok", "drop", "dep"} : Lands(2, o)
    \/ ph[i] = "map" /\ \E o \in {"old", "new", "none"} : MapLands(o)
    \/ \E o \in {"there", "gone", "drop"} : HeadLands(i, o)
    \/ PauseEnds(i)

OwnBuildWhileThere == P!OwnBuildWhileThere(dep # "gone", \E i \in Islands : ph[i] = "woke2")
FailsOnlyWhenHurt == \A i \in Islands : P!FailsOnlyWhenHurt(ph[i] = "failed", hurt[i])
ReloadOnlyWhenBroken == P!ReloadOnlyWhenBroken(said, \E f \in Files : broken[f])
ReloadSaidOnce == P!ReloadSaidOnce(said)
FreshUrl == P!FreshUrl(reused)
RoundsHearTheirRead == P!RoundsHearTheirRead(lost)
Settles == \A i \in Islands : ~P!Settles(ph[i] \in Waiting) ~> P!Settles(ph[i] \in Waiting)
====

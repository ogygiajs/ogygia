---- MODULE IslandCodeLoad ----
\* How the page loads an island's code (packages/core/src/runtime/entry-locations.ts: import_entry,
\* load_entry, recover_location, is_gone, the current build's map and the fallback report;
\* import-again.ts: import_file, its flights of each file, import_again and the import-again machine,
\* read from its generated module). RegionWake takes the whole load as one step of the network's;
\* this design is that step. DeployThaw is a producer's own deploy, told to its peers; here the page
\* outlived its build.
\*
\* The page came from build 1: each island of one entry knows its file there (file 1). The app
\* asks for the entry's code (an island wakes, first or again after it failed), and a deploy may
\* make the next build current (the app's world), keeping the earlier builds' files or not, up to
\* MaxDeploys times. Each build has its file of the entry. Each file has one load out at a time,
\* which every island asking for it joins; once a load lands, every later ask is answered by it. A
\* file's first load imports its own URL; once that failed, each load asks under a fresh URL
\* (`og-retry`), since the browser keeps a failed URL failed for the life of the page. A load whose
\* own URL got no response (a dropped download) asks once more at once. A download lands (the
\* network's step): the module comes and runs; or it fails, dropped (no response), gone (404), or
\* with its file come and a file it imports failed (a dependency's failure, which the browser keeps:
\* every later download of that file fails the same way). A retry whose own file came and still
\* failed leaves the file stuck, said once per page as needing a reload.
\*
\* An island whose file 1 failed reads the current build's map (one read out at a time, shared,
\* and a map read is kept). A map that names another build's file loads that at once, file 1 there
\* or not: the islands docs' retry with the current build's file. A map that names file 1 asks
\* whether file 1 is gone (a HEAD of its own): gone, the map is one a cache kept from before the
\* deploy, let go and read again after a wait, up to the rollover's rounds; there, the failure
\* stands. The file a map named that is gone in its turn (a later deploy took it) sends its islands
\* to read the map again, as a file 1 gone does. A move to another build's file is reported, with
\* whether it woke the island.
\*
\* Not modelled: the browser saying it is offline (the failure stands at once), an entry with no
\* known file (the page's build map), a map that does not name the entry, a timing entry that lands
\* after its import failed (Firefox) or never (WebKit, and the status asked of the server), a
\* module that throws as it runs (RegionWake's), the wake's own tries after a failed load
\* (`region_fetch`, core.ts: here the app may ask again), and a second entry: each entry's files,
\* loads and map lookup are its own, and only the map read and the map kept are shared, both here.
EXTENDS Prelude, Planted

CONSTANTS N, MaxAsks, Rounds, MaxDeploys

Islands == 1..N
Last == MaxDeploys + 1
Builds == 1..Last

Load == INSTANCE Machine_core_import_again_import_again WITH state <- "fresh", stopped <- FALSE

\* cur: the build current now. del: the builds whose files a deploy took. pl: what each file's own
\* URL got (none asked yet, dropped, gone, or it came). ld: each file's loader (the machine). att:
\* its last retry's mark. fl: its load out (none, the first of a load, or the one it asks again).
\* broken: a file it imports failed. ev: how often its module ran. mp: a map read out. mk: the build
\* the map kept names (0: none kept). ph: each island's ask. tg: the build whose file it loads or
\* runs. rd: its round of the rollover. seen: the build its last map named (0: none). hurt:
\* something its ask waited on failed it. rep: the report of its move to another build's file
\* (none, woke, failed). said: reloads said. asks: asks made. reused: a retry asked under a URL
\* asked before. lost: a map read out was thrown away under the islands waiting on it.
VARIABLES cur, del, pl, ld, att, fl, broken, ev, mp, mk, ph, tg, rd, seen, hurt, rep, said, asks,
          reused, lost

vars == <<cur, del, pl, ld, att, fl, broken, ev, mp, mk, ph, tg, rd, seen, hurt, rep, said, asks,
          reused, lost>>

P == INSTANCE IslandCodeLoadPromise

\* An island waiting: on a file's load, the map, its HEAD, its wait between rounds.
Waiting == {"load", "map", "head", "pause"}

Init ==
    /\ cur = 1
    /\ del = {}
    /\ pl = [f \in Builds |-> "none"]
    /\ ld = [f \in Builds |-> Load!Initial]
    /\ att = [f \in Builds |-> 0]
    /\ fl = [f \in Builds |-> "none"]
    /\ broken = [f \in Builds |-> FALSE]
    /\ ev = [f \in Builds |-> 0]
    /\ mp = "none"
    /\ mk = 0
    /\ ph = [i \in Islands |-> "idle"]
    /\ tg = [i \in Islands |-> 1]
    /\ rd = [i \in Islands |-> 1]
    /\ seen = [i \in Islands |-> 0]
    /\ hurt = [i \in Islands |-> FALSE]
    /\ rep = [i \in Islands |-> "none"]
    /\ said = 0
    /\ asks = 0
    /\ reused = FALSE
    /\ lost = FALSE

\* Every move of a loader is along an arrow of its machine.
Arrows == \A f \in Builds : ld'[f] # ld[f] => ld'[f] \in Load!Steps[ld[f]]

\* What a step changes of the islands, the loads out and the maps, as one record.
Now == [ph |-> ph, tg |-> tg, seen |-> seen, hurt |-> hurt, rd |-> rd, rep |-> rep, fl |-> fl,
        att |-> att, mp |-> mp, mk |-> mk, reused |-> reused]

Apply(r) ==
    /\ ph' = r.ph
    /\ tg' = r.tg
    /\ seen' = r.seen
    /\ hurt' = r.hurt
    /\ rd' = r.rd
    /\ rep' = r.rep
    /\ fl' = r.fl
    /\ att' = r.att
    /\ mp' = r.mp
    /\ mk' = r.mk
    /\ reused' = r.reused

Each(f, S, v) == [i \in Islands |-> IF i \in S THEN v ELSE f[i]]
SetPh(r, S, p) == [r EXCEPT !.ph = Each(r.ph, S, p)]
Hurt(r, S) == [r EXCEPT !.hurt = [i \in Islands |-> r.hurt[i] \/ i \in S]]
Report(r, S, v) == [r EXCEPT !.rep = Each(r.rep, S, v)]

\* A retry's mark: one past the last, so its URL is one the browser has not seen.
NextAtt(a) == IF Bug("attempt_reused") /\ a > 0 THEN a ELSE a + 1

\* f's load asks under a fresh URL (`load` is `first` or `again`).
Retry(r, f, load) ==
    [r EXCEPT !.fl[f] = load, !.att[f] = NextAtt(r.att[f]),
              !.reused = r.reused \/ NextAtt(r.att[f]) <= r.att[f]]

\* A load of f starts: its own URL while nothing failed, else a fresh one.
StartLoad(r, f) == IF ld[f] = "fresh" THEN [r EXCEPT !.fl[f] = "first"] ELSE Retry(r, f, "first")

\* Islands S load build f's file in place of their own (a map named it): answered by its load that
\* landed, join the one out, fail at once on a stuck file, or start one.
Jump(r, S, f) ==
    LET r1 == [r EXCEPT !.tg = Each(r.tg, S, f)] IN
    CASE ld[f] = "loaded" -> Report(SetPh(r1, S, "woke"), S, "woke")
      [] r.fl[f] # "none" -> SetPh(r1, S, "load")
      [] ld[f] = "stuck" -> Report(SetPh(Hurt(r1, S), S, "failed"), S, "failed")
      [] OTHER -> SetPh(StartLoad(r1, f), S, "load")

\* Islands S go by a map that names build m's file: their own (file 1) asks whether it is gone, before
\* they leave it; another build's loads at once. A map that names file 1 after a deploy is a cache's
\* (the network's, or the one the page kept from before it).
Use(r, S, m) ==
    LET r1 == IF m = 1 /\ cur > 1 THEN Hurt(r, S) ELSE r
        r2 == [r1 EXCEPT !.seen = Each(r1.seen, S, m)] IN
    IF m = 1 THEN SetPh(r2, S, "head") ELSE Jump(r2, S, m)

\* Islands S recover from file 1's failure (a round of the rollover): the map kept, else a read.
Recover(r, S) ==
    IF r.mk # 0 THEN Use(r, S, r.mk) ELSE SetPh([r EXCEPT !.mp = "out"], S, "map")

\* Islands S ask for file 1: answered by its load that landed, join the one out, recover at once
\* from a stuck file, or start one.
Join1(r, S) ==
    CASE Bug("jumps_unasked") /\ cur > 1 -> Jump(r, S, cur)
      [] ld[1] = "loaded" -> SetPh(r, S, "woke")
      [] r.fl[1] # "none" -> SetPh(r, S, "load")
      [] ld[1] = "stuck" -> Recover(Hurt(r, S), S)
      [] OTHER -> SetPh(StartLoad(r, 1), S, "load")

\* Island i asks for the entry's code: its wake, first or again after it failed.
Asks(i) ==
    /\ ph[i] \in {"idle", "failed"}
    /\ asks < MaxAsks
    /\ asks' = asks + 1
    /\ Apply(Join1([Now EXCEPT !.hurt[i] = FALSE, !.rd[i] = 1, !.seen[i] = 0, !.tg[i] = 1,
                               !.rep[i] = "none"], {i}))
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, said, lost>>

\* A deploy makes the next build current, keeping the earlier builds' files or not.
Deploys(k) ==
    /\ cur < Last
    /\ cur' = cur + 1
    /\ del' = IF k = "gone" THEN del \cup 1..cur ELSE del
    /\ UNCHANGED <<pl, ld, att, fl, broken, ev, mp, mk, ph, tg, rd, seen, hurt, rep, said, asks,
                   reused, lost>>

App ==
    \/ \E i \in Islands : Asks(i)
    \/ \E k \in {"kept", "gone"} : Deploys(k)

There(f) == f \notin del

\* Islands S whose map named a file that is gone: the map is let go and read again next round (in
\* the last, the failure stands: the maps named only files that were gone).
Again(r, S) ==
    LET more == {i \in S : r.rd[i] < Rounds} IN
    Report(SetPh(SetPh(Hurt([r EXCEPT !.mk = 0], S \ more), more, "pause"), S \ more, "failed"),
           S \ more, "failed")

\* f's download out lands: its module comes and runs; or it fails, dropped (no response), gone (the
\* server answered 404), or broken (its file came, a file it imports failed). A first load fails
\* into `failed`; a retry whose own file came is stuck (said once per page); a load whose own URL
\* got no response asks once more; else the load fails, and the islands waiting on file 1 recover;
\* on another build's file gone, read the map again; else fail.
Lands(f, o) ==
    /\ fl[f] # "none"
    /\ CASE o = "ok" -> There(f) /\ ~broken[f]
         [] o = "gone" -> ~There(f)
         [] o = "dep" -> There(f)
         [] OTHER -> TRUE
    /\ LET plain == ld[f] = "fresh"
           W == {i \in Islands : ph[i] = "load" /\ tg[i] = f}
       IN IF o = "ok"
          THEN LET r1 == SetPh([Now EXCEPT !.fl[f] = "none"], W, "woke") IN
               /\ ld' = [ld EXCEPT ![f] = "loaded"]
               /\ ev' = [ev EXCEPT ![f] = ev[f] + 1]
               /\ pl' = IF plain THEN [pl EXCEPT ![f] = "came"] ELSE pl
               /\ Apply(IF f = 1 THEN r1 ELSE Report(r1, W, "woke"))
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
                     ELSE IF f = 1
                     THEN Apply(IF Bug("gone_not_recovered") /\ o = "gone"
                                THEN SetPh(r2, W, "failed") ELSE Recover(r2, W))
                     ELSE IF o = "gone" /\ ~Bug("gone_target_fails")
                     THEN Apply(Again(r2, W))
                     ELSE Apply(Report(SetPh(r2, W, "failed"), W, "failed"))
    /\ UNCHANGED <<cur, del, asks, lost>>
    /\ Arrows

\* The map read lands: unreadable (each island waits for its next round, or fails in its last),
\* or naming build o's file (the current build's, or an earlier one's a cache kept).
MapLands(o) ==
    /\ mp = "out"
    /\ o <= cur
    /\ LET W == {i \in Islands : ph[i] = "map"}
           r0 == [Now EXCEPT !.mp = "none"]
       IN IF o = 0
          THEN LET r1 == [Hurt(r0, W) EXCEPT !.seen = Each(seen, W, 0), !.mk = 0]
                   more == {i \in W : rd[i] < Rounds \/ Bug("last_round_waits")}
               IN Apply(SetPh(SetPh(r1, more, "pause"), W \ more, "failed"))
          ELSE Apply(Use([r0 EXCEPT !.mk = o], W, o))
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, said, asks, lost>>

\* Island i's HEAD of file 1 lands: there, gone (404), or no answer (not gone). Gone, the map is let
\* go and read again next round (or, in its last, the failure stands); else file 1's failure
\* stands. Letting the map go lets the map kept go, never a read out that other islands wait on.
HeadLands(i, o) ==
    /\ ph[i] = "head"
    /\ CASE o = "gone" -> ~There(1)
         [] o = "there" -> There(1)
         [] OTHER -> TRUE
    /\ LET r0 == IF o = "drop" THEN Hurt(Now, {i}) ELSE Now IN
       IF o = "gone"
       THEN LET cut == IF Bug("head_drops_read") /\ mp = "out"
                       THEN {j \in Islands : ph[j] = "map"} ELSE {}
                more == {j \in cut : rd[j] < Rounds}
                r1 == [r0 EXCEPT !.mp = IF cut # {} THEN "none" ELSE r0.mp,
                                 !.seen = Each(r0.seen, cut, 0), !.mk = 0]
                r2 == SetPh(SetPh(r1, more, "pause"), cut \ more, "failed")
            IN /\ lost' = (lost \/ cut # {})
               /\ Apply(SetPh(r2, {i}, IF rd[i] < Rounds THEN "pause" ELSE "failed"))
       ELSE /\ Apply(SetPh(r0, {i}, "failed"))
            /\ UNCHANGED lost
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, said, asks>>

\* Island i's wait between rounds ends: its next round reads the map kept, or reads it.
PauseEnds(i) ==
    /\ ph[i] = "pause"
    /\ Apply(Recover([Now EXCEPT !.rd[i] = IF rd[i] < Rounds THEN rd[i] + 1 ELSE rd[i]], {i}))
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, said, asks, lost>>

\* What is owed: each island waiting gets its answer. The network lands what it waits on (its
\* file's load, the map read, its HEAD), and its wait between rounds ends. The last build's file
\* is never gone: no deploy follows it.
Owers == Islands
Busy(i) == ph[i] \in Waiting
OwedBy(i) ==
    \/ ph[i] = "load" /\ \E f \in Builds, o \in {"ok", "drop", "dep"} : tg[i] = f /\ Lands(f, o)
    \/ ph[i] = "load" /\ \E f \in Builds \ {Last} : tg[i] = f /\ Lands(f, "gone")
    \/ ph[i] = "map" /\ \E o \in 0..Last : MapLands(o)
    \/ \E o \in {"there", "gone", "drop"} : HeadLands(i, o)
    \/ PauseEnds(i)

OtherBuildOnlyNamed ==
    \A i \in Islands : P!OtherBuildOnlyNamed(ph[i] = "woke" /\ tg[i] # 1, seen[i] = tg[i])
FailsOnlyWhenHurt == \A i \in Islands : P!FailsOnlyWhenHurt(ph[i] = "failed", hurt[i])
ReloadOnlyWhenBroken == P!ReloadOnlyWhenBroken(said, \E f \in Builds : broken[f])
ReloadSaidOnce == P!ReloadSaidOnce(said)
FreshUrl == P!FreshUrl(reused)
RoundsHearTheirRead == P!RoundsHearTheirRead(lost)
Settles == \A i \in Islands : ~P!Settles(ph[i] \in Waiting) ~> P!Settles(ph[i] \in Waiting)
====

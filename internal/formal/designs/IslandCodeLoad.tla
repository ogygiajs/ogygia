---- MODULE IslandCodeLoad ----
\* How the page loads an island's code (packages/core/src/runtime/entry-locations.ts: import_entry,
\* load_entry, recover_entry, is_gone, the current build's map and the fallback report;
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
\* own URL got no response (a dropped download) or came (its head came, and a body can still break
\* on the way, #3179) asks once more at once; one the server answered 404 for does not. A download
\* lands (the network's step): the module comes and runs; or it fails, dropped (no response), gone
\* (404), cut (its head came and its body broke on the way: a network failure a fresh URL heals), or
\* with its file come and a file it imports failed (a dependency's failure, which the browser keeps:
\* every later download of that file fails the same way). A retry whose own file came and still
\* failed leaves the file stuck. The page says once that it needs a reload, and only as an island
\* whose load holds a stuck file's failure fails: before that, its recovery may still wake it on
\* the current build's file.
\*
\* An island whose file 1 failed recovers in rounds of the rollover. Each round goes by the current
\* build's map (one read out at a time, shared; a map read is kept until an island that went by
\* that copy lets it go): unreadable, it waits for the next round. A map that names another build's
\* file, or from the second round on any file, is imported at once (the islands docs' retry with
\* the current build's file); in the first round a map that names file 1 is not imported again.
\* Then, unless an import woke it, the island asks whether the file the map named is gone (a HEAD
\* of its own): gone, the map it went by was a cache's or is out of date, so it lets that copy go
\* (never a read out, nor a copy read after it) and waits for the next round; there, or no answer,
\* the failure stands. After the last round the failure stands. Each island whose recovery
\* imported a file reports it, with whether it woke the island.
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
\* the map kept names (0: none kept). ph: each island's ask. tg: the build whose file it loads, asks
\* about or runs. rd: its round of the rollover. seen: the build its last map named (0: none). held:
\* the map copy it went by is the one kept. hurt: something its ask waited on failed it. rep: its
\* recovery's report (none, moved: it imported a file and has not settled, woke, failed). said:
\* reloads said. asks: asks made. reused: a retry asked under a URL asked before. lost: a map read
\* out was thrown away under the islands waiting on it. se: the failure each island's load holds is
\* a stuck file's. early: a reload was said while no island had failed.
VARIABLES cur, del, pl, ld, att, fl, broken, ev, mp, mk, ph, tg, rd, seen, held, hurt, rep, said,
          asks, reused, lost, se, early

vars == <<cur, del, pl, ld, att, fl, broken, ev, mp, mk, ph, tg, rd, seen, held, hurt, rep, said,
          asks, reused, lost, se, early>>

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
    /\ held = [i \in Islands |-> FALSE]
    /\ hurt = [i \in Islands |-> FALSE]
    /\ rep = [i \in Islands |-> "none"]
    /\ said = 0
    /\ asks = 0
    /\ reused = FALSE
    /\ lost = FALSE
    /\ se = [i \in Islands |-> FALSE]
    /\ early = FALSE

\* Every move of a loader is along an arrow of its machine.
Arrows == \A f \in Builds : ld'[f] # ld[f] => ld'[f] \in Load!Steps[ld[f]]

\* What a step changes of the islands, the loads out, the maps and the reloads said, as one record.
Now == [ph |-> ph, tg |-> tg, seen |-> seen, held |-> held, hurt |-> hurt, rd |-> rd, rep |-> rep,
        fl |-> fl, att |-> att, mp |-> mp, mk |-> mk, reused |-> reused, said |-> said, se |-> se]

Apply(r) ==
    /\ ph' = r.ph
    /\ tg' = r.tg
    /\ seen' = r.seen
    /\ held' = r.held
    /\ hurt' = r.hurt
    /\ rd' = r.rd
    /\ rep' = r.rep
    /\ fl' = r.fl
    /\ att' = r.att
    /\ mp' = r.mp
    /\ mk' = r.mk
    /\ reused' = r.reused
    /\ said' = r.said
    /\ se' = r.se
    /\ early' = (early \/ (r.said > said /\ \A i \in Islands : r.ph[i] # "failed"))

Each(f, S, v) == [i \in Islands |-> IF i \in S THEN v ELSE f[i]]
SetPh(r, S, p) == [r EXCEPT !.ph = Each(r.ph, S, p)]
Hurt(r, S) == [r EXCEPT !.hurt = [i \in Islands |-> r.hurt[i] \/ i \in S]]
Report(r, S, v) == [r EXCEPT !.rep = Each(r.rep, S, v)]
Stuck(r, S, v) == [r EXCEPT !.se = Each(r.se, S, v)]

\* The page says it needs a reload: once, unless a planted bug says it each time.
Say(r) == IF r.said = 0 \/ Bug("reload_said_each") THEN [r EXCEPT !.said = r.said + 1] ELSE r

\* Islands S fail: each whose recovery imported a file reports that it did not wake. One whose
\* load holds a stuck file's failure has no recovery left: the page says it needs a reload.
Fail(r, S) ==
    LET M == {i \in S : r.rep[i] = "moved"}
        r1 == Report(SetPh(r, S, "failed"), M, "failed")
    IN IF \E i \in S : r.se[i] THEN Say(r1) ELSE r1

\* Islands S wake: each whose recovery imported a file reports that it woke.
Wake(r, S) ==
    LET M == {i \in S : r.rep[i] = "moved"} IN Report(SetPh(r, S, "woke"), M, "woke")

\* Islands S are done with their round: the next one after a wait, or in the last the failure
\* stands (the rollover's rounds ran out on maps that named no file it could load).
NextRound(r, S) ==
    LET more == {i \in S : r.rd[i] < Rounds} IN
    SetPh(Fail(Hurt(r, S \ more), S \ more), more, "pause")

\* A retry's mark: one past the last, so its URL is one the browser has not seen.
NextAtt(a) == IF Bug("attempt_reused") /\ a > 0 THEN a ELSE a + 1

\* f's load asks under a fresh URL (`load` is `first` or `again`).
Retry(r, f, load) ==
    [r EXCEPT !.fl[f] = load, !.att[f] = NextAtt(r.att[f]),
              !.reused = r.reused \/ NextAtt(r.att[f]) <= r.att[f]]

\* A load of f starts: its own URL while nothing failed, else a fresh one.
StartLoad(r, f) == IF ld[f] = "fresh" THEN [r EXCEPT !.fl[f] = "first"] ELSE Retry(r, f, "first")

\* Islands S import build f's file to recover (a map named it): answered by its load that landed,
\* join the one out, a stuck file failing at once (they ask about it), or start one.
Jump(r, S, f) ==
    LET r1 == Report([r EXCEPT !.tg = Each(r.tg, S, f)], S, "moved") IN
    CASE S = {} -> r
      [] ld[f] = "loaded" -> Wake(r1, S)
      [] r.fl[f] # "none" -> SetPh(r1, S, "load")
      [] ld[f] = "stuck" -> SetPh(Stuck(Hurt(r1, S), S, TRUE), S, "head")
      [] OTHER -> SetPh(StartLoad(r1, f), S, "load")

\* Islands S go by a map that names build m's file, the copy kept: in their first round their own
\* file (file 1) is not imported again, they ask whether it is gone; else they import it. A map that
\* names an earlier build's file than the current one is a cache's (the network's, or the copy the
\* page kept from before a deploy).
Use(r, S, m) ==
    LET r1 == IF m < cur THEN Hurt(r, S) ELSE r
        r2 == [r1 EXCEPT !.seen = Each(r1.seen, S, m), !.held = Each(r1.held, S, TRUE)]
        first == {i \in S : m = 1 /\ r.rd[i] = 1} IN
    Jump(SetPh([r2 EXCEPT !.tg = Each(r2.tg, first, 1)], first, "head"), S \ first, m)

\* Islands S start a round of the rollover: the map kept, else a read.
Recover(r, S) ==
    CASE S = {} -> r
      [] r.mk # 0 -> Use(r, S, r.mk)
      [] OTHER -> SetPh([r EXCEPT !.mp = "out"], S, "map")

\* Islands S ask for file 1: answered by its load that landed, join the one out, recover at once
\* from a stuck file, or start one.
Join1(r, S) ==
    CASE Bug("jumps_unasked") /\ cur > 1 -> Jump(r, S, cur)
      [] ld[1] = "loaded" -> SetPh(r, S, "woke")
      [] r.fl[1] # "none" -> SetPh(r, S, "load")
      [] ld[1] = "stuck" -> Recover(Stuck(Hurt(r, S), S, TRUE), S)
      [] OTHER -> SetPh(StartLoad(r, 1), S, "load")

\* Island i asks for the entry's code: its wake, first or again after it failed.
Asks(i) ==
    /\ ph[i] \in {"idle", "failed"}
    /\ asks < MaxAsks
    /\ asks' = asks + 1
    /\ Apply(Join1([Now EXCEPT !.hurt[i] = FALSE, !.rd[i] = 1, !.seen[i] = 0, !.tg[i] = 1,
                               !.held[i] = FALSE, !.rep[i] = "none", !.se[i] = FALSE], {i}))
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, lost>>

\* A deploy makes the next build current, keeping the earlier builds' files or not.
Deploys(k) ==
    /\ cur < Last
    /\ cur' = cur + 1
    /\ del' = IF k = "gone" THEN del \cup 1..cur ELSE del
    /\ UNCHANGED <<pl, ld, att, fl, broken, ev, mp, mk, ph, tg, rd, seen, held, hurt, rep, said,
                   asks, reused, lost, se, early>>

App ==
    \/ \E i \in Islands : Asks(i)
    \/ \E k \in {"kept", "gone"} : Deploys(k)

There(f) == f \notin del

\* f's download out lands: its module comes and runs; or it fails, dropped (no response), gone (the
\* server answered 404), cut (its head came, its body broke), or broken (its file came, a file it
\* imports failed). A first load fails into `failed`; a retry whose own file came is stuck (a cut
\* retry is a network failure, though its head came: only the planted bug `cut_retry_stuck` reads it
\* as stuck); a load whose own URL got no response or came asks once more; else the load fails: the
\* islands whose first load it was recover, holding its failure, and the islands it was a recovery's
\* import of ask whether the file is gone.
Lands(f, o) ==
    /\ fl[f] # "none"
    /\ CASE o = "ok" -> There(f) /\ ~broken[f]
         [] o = "gone" -> ~There(f)
         [] o \in {"dep", "cut"} -> There(f)
         [] OTHER -> TRUE
    /\ LET plain == ld[f] = "fresh"
           W == {i \in Islands : ph[i] = "load" /\ tg[i] = f}
           W1 == {i \in W : rep[i] = "moved"}
       IN IF o = "ok"
          THEN /\ ld' = [ld EXCEPT ![f] = "loaded"]
               /\ ev' = [ev EXCEPT ![f] = ev[f] + 1]
               /\ pl' = IF plain THEN [pl EXCEPT ![f] = "came"] ELSE pl
               /\ Apply(Wake([Now EXCEPT !.fl[f] = "none"], W))
               /\ UNCHANGED broken
          ELSE LET heard == IF o = "drop" THEN "drop" ELSE IF o = "gone" THEN "gone" ELSE "came"
                   pl2 == IF plain THEN [pl EXCEPT ![f] = heard] ELSE pl
                   stuck == ~plain /\ (o = "dep" \/ (Bug("gone_reads_stuck") /\ o = "gone")
                                        \/ (Bug("cut_retry_stuck") /\ o = "cut"))
                   r0 == Stuck(IF o \in {"drop", "dep", "cut"} THEN Hurt(Now, W) ELSE Now, W, stuck)
                   r1 == IF stuck /\ Bug("reload_said_at_stuck") THEN Say(r0) ELSE r0
                   r2 == [r1 EXCEPT !.fl[f] = "none"]
                   W0 == W \ W1
                   r3 == IF Bug("gone_target_fails") /\ o = "gone" THEN Fail(r2, W1)
                         ELSE SetPh(r2, W1, "head")
               IN /\ ld' = [ld EXCEPT ![f] = IF stuck THEN "stuck" ELSE "failed"]
                  /\ pl' = pl2
                  /\ broken' = [broken EXCEPT ![f] = broken[f] \/ o = "dep"]
                  /\ UNCHANGED ev
                  /\ IF fl[f] = "first" /\ pl2[f] \in {"drop", "came"} /\ ~stuck
                     THEN Apply(Retry(r1, f, "again"))
                     ELSE Apply(IF Bug("gone_not_recovered") /\ o = "gone" THEN Fail(r3, W0)
                                ELSE Recover(r3, W0))
    /\ UNCHANGED <<cur, del, asks, lost>>
    /\ Arrows

\* The map read lands: unreadable (each island waits for its next round, or fails in its last),
\* or naming build o's file (the current build's, or an earlier one's a cache kept). A copy read
\* is kept, and the islands waiting went by it.
MapLands(o) ==
    /\ mp = "out"
    /\ o <= cur
    /\ LET W == {i \in Islands : ph[i] = "map"}
           r0 == [Now EXCEPT !.mp = "none"]
       IN IF o = 0
          THEN LET r1 == [Hurt(r0, W) EXCEPT !.seen = Each(seen, W, 0)]
                   more == {i \in W : rd[i] < Rounds \/ Bug("last_round_waits")}
               IN Apply(SetPh(Fail(r1, W \ more), more, "pause"))
          ELSE Apply(Use([r0 EXCEPT !.mk = o, !.held = [i \in Islands |-> FALSE]], W, o))
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, asks, lost>>

\* Island i's HEAD of the file its map named lands: there, gone (404), or no answer (not gone).
\* Gone, it lets go of the map copy it went by, if that is the one kept (never a read out, nor a
\* copy read after it), and its round is done; else its failure stands.
HeadLands(i, o) ==
    /\ ph[i] = "head"
    /\ CASE o = "gone" -> ~There(tg[i])
         [] o = "there" -> There(tg[i])
         [] OTHER -> TRUE
    /\ IF o = "gone"
       THEN LET cut == IF Bug("head_drops_read") /\ mp = "out"
                       THEN {j \in Islands : ph[j] = "map"} ELSE {}
                r1 == [Now EXCEPT !.mp = IF cut # {} THEN "none" ELSE mp,
                                  !.seen = Each(seen, cut, 0),
                                  !.mk = IF held[i] THEN 0 ELSE mk,
                                  !.held = IF held[i] THEN [j \in Islands |-> FALSE] ELSE held]
            IN /\ lost' = (lost \/ cut # {})
               /\ Apply(NextRound(Hurt(r1, cut), cut \cup {i}))
       ELSE /\ Apply(Fail(IF o = "drop" THEN Hurt(Now, {i}) ELSE Now, {i}))
            /\ UNCHANGED lost
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, asks>>

\* Island i's wait between rounds ends: its next round reads the map kept, or reads it.
PauseEnds(i) ==
    /\ ph[i] = "pause"
    /\ Apply(Recover([Now EXCEPT !.rd[i] = IF rd[i] < Rounds THEN rd[i] + 1 ELSE rd[i]], {i}))
    /\ UNCHANGED <<cur, del, pl, ld, broken, ev, asks, lost>>

\* What is owed: each island waiting gets its answer. The network lands what it waits on (its
\* file's load, the map read, its HEAD), and its wait between rounds ends. The last build's file
\* is never gone: no deploy follows it.
Owers == Islands
Busy(i) == ph[i] \in Waiting
OwedBy(i) ==
    \/ ph[i] = "load" /\ \E f \in Builds, o \in {"ok", "drop", "dep", "cut"} : tg[i] = f /\ Lands(f, o)
    \/ ph[i] = "load" /\ \E f \in Builds \ {Last} : tg[i] = f /\ Lands(f, "gone")
    \/ ph[i] = "map" /\ \E o \in 0..Last : MapLands(o)
    \/ \E o \in {"there", "gone", "drop"} : HeadLands(i, o)
    \/ PauseEnds(i)

OtherBuildOnlyNamed ==
    \A i \in Islands : P!OtherBuildOnlyNamed(ph[i] = "woke" /\ tg[i] # 1, seen[i] = tg[i])
FailsOnlyWhenHurt == \A i \in Islands : P!FailsOnlyWhenHurt(ph[i] = "failed", hurt[i])
ReloadOnlyWhenBroken == P!ReloadOnlyWhenBroken(said, \E f \in Builds : broken[f], early)
ReloadSaidOnce == P!ReloadSaidOnce(said)
FreshUrl == P!FreshUrl(reused)
RoundsHearTheirRead == P!RoundsHearTheirRead(lost)
Settles == \A i \in Islands : ~P!Settles(ph[i] \in Waiting) ~> P!Settles(ph[i] \in Waiting)
====

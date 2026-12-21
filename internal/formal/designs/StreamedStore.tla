---- MODULE StreamedStore ----
\* A streamed page kept by the page store (packages/postrender/src/server.ts: the tee's flush and
\* `ticket.settle`) over core's vary store (packages/core/src/server/vary-store.ts: `get`, the
\* flight, the tickets, `evict`; vary-commit.ts: the commit behind `CommitIO`), driving the vary
\* store's flight and write steps as VaryTree states them, for one page of one store.
\*
\* A request reads the page's leaf: a valid one is served whole (a hit), unless a ticket of the
\* page is retracting. A miss passes the one cap (`STREAM_RENDERS_PER_KEY`, `Cap`), then joins the
\* page's flight or opens it with a ticket stamped with the fence; a joiner released at the
\* opener's headers passes the cap again and renders with a ticket of its own. A render streams:
\* its headers leave first (its first answer, never granted; the flight lands `headersLeft` and
\* lets its joiners go), it reads `f` before its head or after it, and it ends: closed whole, closed
\* with an error card, or its visitor left. The tee settles the ticket synchronously with the last
\* chunk of a stream that closed whole, keyed on every read it made; any other end is a cut render
\* and stores nothing. The commit checks the fence and the ttl, puts the leaf (`ifOlderThan:
\* started`), and checks the fence again once the put answered: moved, it evicts the page again,
\* now and once the put settled. The ticket's one end answers its flight (if still out) and gives
\* its count back. An evict (`invalidate`) marks the page, bumps the fence, drops the flight,
\* evicts at the backend and purges the edge, in that order; one from a second process that shares
\* the backend marks, evicts and purges. The edge may fill from a valid leaf.
\*
\* The run starts in one of five modes: "cap" (three visitors), "leave" (two, who may leave),
\* "evict" (one
\* visitor, an evict from either process, an edge; process 1's clock runs a tick ahead of process
\* 2's), "time" (two visitors, the leaf expires), and "fail" (one visitor, the commit's task may
\* time out).
\*
\* Not modelled: the stream's parts one by one (LateStream: here its end is one step, whole or
\* carded, or the visitor's leave), a per-visitor read, `too_large`, the vary tree's nodes and a
\* second value (VaryTree), a put that fails or never answers (VaryTree), the edge's own grant
\* (a later hit's answer is granted, `edge-grant`), Kit's streamed load promises.
EXTENDS Prelude, Planted, Integers

CONSTANTS MaxReqs, Cap

Reqs == 1..MaxReqs
Modes == {"cap", "leave", "evict", "time", "fail"}

\* The leaf: whether there is one, whether it is of a stream that closed whole with no card, its
\* render's visitor left, its keys hold f, the evicts started when its render began (ep), when it
\* was written (wr), and whether it expired.
NoLeaf == [k |-> FALSE, whole |-> FALSE, cut |-> FALSE, fv |-> FALSE, ep |-> 0, wr |-> 0,
           exp |-> FALSE]

\* A request: ph ("idle", "cap": waiting at the cap, "wait": joined the flight, "render": rendering,
\* its headers not out, "stream": its headers out, "alone": rendering with no ticket, "done":
\* answered, "gone": left); rel: released at the headers; on: the opener it joined; arr: came after
\* an evict answered; gold: was served a copy from before it; granted: its first answer was granted.
\* Its ticket: tk ("none", "rendering", "committing", "ended"); fly: its flight is out; fo: the
\* flight's answer ("none", "hl", "null", "entry", "stale"); st: its start; ep: evicts started then;
\* bmp, mvd: the local fence bumped, the mark moved since its stamp; kf: f is in the keys it
\* writes; whole: its stream closed whole; cut: its visitor left; bp: the commit's body ("-",
\* "body", "puts", "done"); res: what the body found; pl: the leaf put ("-", "out", "true",
\* "false"); plf: the leaf it plans; cp: the wrapper ("-", "run", "wait"); oc: how it ended; task:
\* the commit's task live.
Idle == [ph |-> "idle", rel |-> FALSE, on |-> 0, arr |-> FALSE, gold |-> FALSE, granted |-> FALSE,
         tk |-> "none", fly |-> FALSE, fo |-> "none", st |-> 0, ep |-> 0, bmp |-> FALSE,
         mvd |-> FALSE, kf |-> FALSE, whole |-> FALSE, cut |-> FALSE, bp |-> "-", res |-> "-",
         pl |-> "-", plf |-> NoLeaf, cp |-> "-", oc |-> "-", task |-> TRUE]

\* now: process 2's clock (process 1's is one ahead); leaf, edge: the backend's and the edge's copy;
\* markT: the clock time the last mark was written at; cnt: the running count; ev, evp: the app's
\* evict (its step, its process); evs, eva: evicts started, answered; h: what the run has seen (a
\* put after its task ended, a put refused by an expired leaf).
VARIABLES mode, now, leaf, edge, markT, cnt, ev, evp, evs, eva, h, q

vars == <<mode, now, leaf, edge, markT, cnt, ev, evp, evs, eva, h, q>>

S == INSTANCE StreamedStorePromise
V == INSTANCE VaryTreePromise

Init ==
    /\ mode \in Modes
    /\ now = 0
    /\ leaf = NoLeaf
    /\ edge = NoLeaf
    /\ markT = 0
    /\ cnt = 0
    /\ ev = "idle"
    /\ evp = 1
    /\ evs = 0
    /\ eva = 0
    /\ h = [late |-> FALSE, blk |-> FALSE]
    /\ q = [r \in Reqs |-> Idle]

Clock1 == now + 1
Room == CASE mode = "cap" -> 3 [] mode \in {"evict", "fail"} -> 1 [] OTHER -> 2

\* `valid`: a leaf that did not expire.
Valid(e) == e.k /\ ~e.exp

\* r's ticket is fresh: its local stamp unmoved and the mark as it read it (with
\* mark_compared_by_clock, the mark moved only when written at a later clock time than its start;
\* with put_after_evict_during_stream, a ticket whose flight landed at its headers is fenced by
\* its flight alone).
Fresh(x) ==
    \/ Bug("put_after_evict_during_stream") /\ x.fo = "hl"
    \/ ~x.bmp /\ ~(x.mvd /\ (~Bug("mark_compared_by_clock") \/ markT > x.st))

Retracting == \E o \in Reqs : q[o].tk = "committing" /\ ~Fresh(q[o])

\* A copy from before the app's evict.
Old(e) == e.k /\ e.ep < evs

\* x ends its ticket with outcome oc: its flight answered if still out (with
\* cut_opener_flight_unsettled, a cut one's left out). What only its commit read is forgotten.
Ended(x, oc, cut) ==
    LET answer == x.fly /\ ~(cut /\ Bug("cut_opener_flight_unsettled"))
    IN [x EXCEPT !.tk = "ended", !.oc = oc, !.cp = "-", !.bp = "-", !.pl = "-", !.task = TRUE,
                 !.st = 0, !.ep = 0, !.bmp = FALSE, !.mvd = FALSE, !.kf = FALSE, !.whole = FALSE,
                 !.cut = FALSE, !.res = "-", !.plf = NoLeaf,
                 !.fly = IF answer THEN FALSE ELSE x.fly,
                 !.fo = IF answer THEN (IF oc = "stored" THEN "entry" ELSE "null") ELSE x.fo]

\* r, as x, takes a ticket (opening the flight when f).
Open(r, x, f) ==
    /\ q' = [q EXCEPT ![r] = [x EXCEPT !.ph = "render", !.tk = "rendering", !.fly = f, !.fo = "none",
                                       !.st = Clock1, !.ep = evs, !.bmp = FALSE, !.mvd = FALSE,
                                       !.rel = FALSE, !.whole = FALSE, !.cut = FALSE,
                                       !.task = TRUE]]
    /\ cnt' = cnt + 1

\* r, as x, missed: the one cap first (with joiners_unbounded, not for a released joiner), then a
\* ticket alone for a released joiner, else the flight, joined or opened.
Miss(r, x) ==
    IF (~x.rel \/ ~Bug("joiners_unbounded")) /\ cnt >= Cap
    THEN /\ q' = [q EXCEPT ![r] = [x EXCEPT !.ph = "cap"]]
         /\ UNCHANGED cnt
    ELSE IF x.rel THEN Open(r, x, FALSE)
    ELSE IF \E o \in Reqs : q[o].fly
    THEN /\ q' = [q EXCEPT ![r] = [x EXCEPT !.ph = "wait", !.on = CHOOSE o \in Reqs : q[o].fly]]
         /\ UNCHANGED cnt
    ELSE Open(r, x, TRUE)

\* r, as x, reads the leaf.
Walk(r, x) ==
    IF Valid(leaf) /\ ~Retracting
    THEN /\ q' = [q EXCEPT ![r] = [x EXCEPT !.ph = "done", !.gold = x.arr /\ Old(leaf), !.arr = FALSE]]
         /\ UNCHANGED cnt
    ELSE Miss(r, x)

Globals == <<mode, now, leaf, edge, markT, ev, evp, evs, eva, h>>

\* A request comes.
Get(r) ==
    /\ q[r].ph = "idle"
    /\ Cardinality({o \in Reqs : q[o].ph # "idle"}) < Room
    /\ Walk(r, [q[r] EXCEPT !.arr = eva > 0])
    /\ UNCHANGED Globals

\* r's visitor leaves while it renders: the stream stops and the ticket ends (with left_kept, the
\* render settles as if whole).
Leave(r) ==
    LET x == q[r] IN
    /\ mode = "leave"
    /\ x.ph \in {"render", "stream"}
    /\ x.tk = "rendering"
    /\ IF Bug("left_kept")
       THEN /\ q' = [q EXCEPT ![r].ph = "gone", ![r].cut = TRUE]
            /\ UNCHANGED cnt
       ELSE /\ q' = [q EXCEPT ![r] = Ended([x EXCEPT !.ph = "gone", !.cut = TRUE], "-", TRUE)]
            /\ cnt' = cnt - 1
    /\ UNCHANGED Globals

\* The app evicts the page from process p.
EvictStarts(p) ==
    /\ mode = "evict"
    /\ ev = "idle"
    /\ evs = 0
    /\ ev' = IF Bug("mark_after_backend_evict") THEN "back" ELSE "mark"
    /\ evp' = p
    /\ evs' = 1
    /\ UNCHANGED <<mode, now, leaf, edge, markT, cnt, eva, h, q>>

\* The edge fills from the leaf.
EdgeFill ==
    /\ mode = "evict"
    /\ ~edge.k
    /\ Valid(leaf)
    /\ edge' = leaf
    /\ UNCHANGED <<mode, now, leaf, markT, cnt, ev, evp, evs, eva, h, q>>

\* The leaf's ttl runs out.
Tick ==
    /\ mode = "time"
    /\ now = 0
    /\ now' = 1
    /\ leaf' = IF leaf.k THEN [leaf EXCEPT !.exp = TRUE] ELSE leaf
    /\ UNCHANGED <<mode, edge, markT, cnt, ev, evp, evs, eva, h, q>>

App ==
    \/ \E r \in Reqs : Get(r) \/ Leave(r)
    \/ \E p \in {1, 2} : EvictStarts(p)
    \/ EdgeFill
    \/ Tick

\* r, at the cap, hears a render end, and reads the leaf again.
CapFrees(r) ==
    /\ q[r].ph = "cap"
    /\ cnt < Cap
    /\ Walk(r, q[r])
    /\ UNCHANGED Globals

\* r hears the flight it joined: released at the headers it passes the cap again; let go by an
\* evict, or told what was stored, it reads the leaf again; told nothing, it renders alone.
Hears(r) ==
    LET x == q[r]
        y == q[x.on]
    IN
    /\ x.ph = "wait"
    /\ y.fo # "none"
    /\ CASE y.fo = "hl" -> Miss(r, [x EXCEPT !.rel = TRUE])
         [] y.fo = "null" -> /\ q' = [q EXCEPT ![r].ph = "alone"]
                             /\ UNCHANGED cnt
         [] OTHER -> Walk(r, x)
    /\ UNCHANGED Globals

\* r's render with no ticket ends: its visitor has it, stored nowhere.
AloneEnds(r) ==
    /\ q[r].ph = "alone"
    /\ q' = [q EXCEPT ![r].ph = "done"]
    /\ UNCHANGED cnt
    /\ UNCHANGED Globals

\* The commit's start, as x: (with store_on_headers, at the headers, of a stream not yet whole).
Commit(x) == [x EXCEPT !.tk = "committing", !.bp = "body", !.cp = "run", !.res = "-", !.pl = "-"]

\* r's headers leave: its first answer goes out, never granted (with first_answer_granted, it
\* is), and its flight lands for its joiners (with streamed_joiner_waits, it stays out until the
\* render ends; with store_on_headers, the page store settles the ticket now).
Headers(r) ==
    LET x == q[r]
        y == [x EXCEPT !.ph = "stream", !.granted = Bug("first_answer_granted"),
                       !.fly = IF Bug("streamed_joiner_waits") THEN x.fly ELSE FALSE,
                       !.fo = IF x.fly /\ ~Bug("streamed_joiner_waits") THEN "hl" ELSE x.fo]
    IN
    /\ x.ph = "render"
    /\ x.tk = "rendering"
    /\ q' = [q EXCEPT ![r] = IF Bug("store_on_headers") THEN Commit([y EXCEPT !.kf = TRUE]) ELSE y]
    /\ UNCHANGED cnt
    /\ UNCHANGED Globals

\* r's stream ends (end): closed whole having read f before its head ("head") or after it
\* ("late"), or closed with an error card ("card"). The tee settles a whole one's ticket in the same step, keyed on every read (with
\* streamed_leaf_head_reads, on the reads before its head); a carded one is cut and its ticket
\* ends. A ticket the page store already settled has nothing more to settle.
Close(r, end) ==
    LET x == q[r]
        how == IF end = "card" THEN "card" ELSE "whole"
        y == [x EXCEPT !.ph = IF x.ph = "stream" THEN "done" ELSE x.ph,
                       !.whole = how = "whole",
                       !.kf = end # "late" \/ ~Bug("streamed_leaf_head_reads")]
    IN
    /\ x.ph = "stream" \/ (x.ph = "gone" /\ x.tk = "rendering")
    /\ IF x.tk = "committing"
       THEN /\ q' = [q EXCEPT ![r].ph = "done"]
            /\ UNCHANGED cnt
       ELSE IF how = "whole"
       THEN /\ q' = [q EXCEPT ![r] = Commit(y)]
            /\ UNCHANGED cnt
       ELSE /\ q' = [q EXCEPT ![r] = Ended([y EXCEPT !.cut = TRUE], "-", TRUE)]
            /\ cnt' = cnt - 1
    /\ UNCHANGED Globals

\* The commit's body: a task that ended issues nothing (with commit_unguarded, it goes on); the
\* fence and the ttl stop it; else it puts the leaf with `ifOlderThan: started`.
Body(r) ==
    LET x == q[r]
        plf == [k |-> TRUE, whole |-> x.whole, cut |-> x.cut, fv |-> x.kf, ep |-> x.ep,
                wr |-> Clock1, exp |-> FALSE]
    IN
    /\ x.bp = "body"
    /\ IF ~x.task /\ ~Bug("commit_unguarded") THEN q' = [q EXCEPT ![r].bp = "done"]
       ELSE IF ~Fresh(x) THEN q' = [q EXCEPT ![r].bp = "done", ![r].res = "moved"]
       ELSE IF Clock1 > x.st THEN q' = [q EXCEPT ![r].bp = "done", ![r].res = "expired"]
       ELSE q' = [q EXCEPT ![r].bp = "puts", ![r].pl = "out", ![r].plf = plf]
    /\ h' = IF ~x.task /\ Bug("commit_unguarded") /\ Fresh(x) /\ Clock1 = x.st
            THEN [h EXCEPT !.late = TRUE] ELSE h
    /\ UNCHANGED cnt
    /\ UNCHANGED <<mode, now, leaf, edge, markT, ev, evp, evs, eva>>

\* r's put lands where the leaf is absent or was written before r's ticket started (with
\* expired_leaf_kept, only where it is absent).
LeafPut(r) ==
    LET x == q[r]
        older == ~leaf.k \/ (leaf.wr < x.st /\ ~Bug("expired_leaf_kept"))
    IN
    /\ x.pl = "out"
    /\ leaf' = IF older THEN x.plf ELSE leaf
    /\ q' = [q EXCEPT ![r].pl = IF older THEN "true" ELSE "false"]
    /\ h' = [h EXCEPT !.blk = @ \/ (~older /\ leaf.wr < x.st)]
    /\ UNCHANGED cnt
    /\ UNCHANGED <<mode, now, edge, markT, ev, evp, evs, eva>>

\* The commit's task times out.
TaskTimesOut(r) ==
    /\ mode = "fail"
    /\ q[r].tk = "committing"
    /\ q[r].cp = "run"
    /\ q[r].task
    /\ q[r].bp # "done"
    /\ q' = [q EXCEPT ![r].task = FALSE]
    /\ UNCHANGED cnt
    /\ UNCHANGED Globals

\* The commit's evict of the page in process 1: the mark, the fence, the flight, the backend and
\* the edge (with reevict_unfanned, the backend alone). y is r's own record after it.
ReEvict(r, y) ==
    /\ leaf' = NoLeaf
    /\ edge' = IF Bug("reevict_unfanned") THEN edge ELSE NoLeaf
    /\ markT' = Clock1
    /\ q' = [o \in Reqs |->
               LET z == IF o = r THEN y ELSE q[o]
                   open == z.tk \in {"rendering", "committing"}
               IN [z EXCEPT !.bmp = z.bmp \/ open, !.mvd = z.mvd \/ open, !.fly = FALSE,
                            !.fo = IF z.fly THEN "stale" ELSE z.fo]]

\* The task ends and the wrapper hears it: a body whose put settled checks the fence again (with
\* fence_checked_before_puts_only, not). A stored commit ends the ticket; any other evicts again
\* now when its put may have written.
Kept(r) ==
    LET x == q[r]
        fenced == IF ~Fresh(x) /\ ~Bug("fence_checked_before_puts_only") THEN "moved" ELSE "stored"
        oc == IF ~x.task THEN "stale" ELSE IF x.bp = "puts" THEN fenced ELSE x.res
        mw == x.pl \in {"out", "true"}
    IN
    /\ x.tk = "committing"
    /\ x.cp = "run"
    /\ x.bp = "done" \/ ~x.task \/ (x.bp = "puts" /\ x.pl # "out")
    /\ IF oc = "stored" \/ ~mw
       THEN /\ q' = [q EXCEPT ![r] = Ended(x, oc, FALSE)]
            /\ cnt' = cnt - 1
            /\ UNCHANGED <<leaf, edge, markT>>
       ELSE /\ ReEvict(r, [x EXCEPT !.oc = oc, !.cp = "wait"])
            /\ UNCHANGED cnt
    /\ UNCHANGED <<mode, now, ev, evp, evs, eva, h>>

\* The put settled: the commit evicts again, and its ticket ends.
Re2(r) ==
    /\ q[r].cp = "wait"
    /\ q[r].pl # "out"
    /\ ReEvict(r, Ended(q[r], q[r].oc, FALSE))
    /\ cnt' = cnt - 1
    /\ UNCHANGED <<mode, now, ev, evp, evs, eva, h>>

\* The evict's steps: process 1 marks, bumps, drops, evicts the backend and purges the edge;
\* process 2 marks, evicts the backend and purges (with mark_after_backend_evict, the backend
\* first).
Order(p) ==
    IF p = 2
    THEN IF Bug("mark_after_backend_evict") THEN <<"back", "mark", "hook">>
         ELSE <<"mark", "back", "hook">>
    ELSE IF Bug("mark_after_backend_evict") THEN <<"back", "mark", "bump", "drop", "hook">>
    ELSE <<"mark", "bump", "drop", "back", "hook">>

EvStep ==
    LET o == Order(evp)
        i == Pos(o, ev)
        open(x) == x.tk \in {"rendering", "committing"}
    IN
    /\ ev # "idle"
    /\ ev' = IF i = Len(o) THEN "idle" ELSE o[i + 1]
    /\ markT' = IF ev = "mark" THEN (IF evp = 1 THEN Clock1 ELSE now) ELSE markT
    /\ q' = [r \in Reqs |->
               LET x == q[r] IN
               CASE ev = "mark" -> [x EXCEPT !.mvd = x.mvd \/ open(x)]
                 [] ev = "bump" -> [x EXCEPT !.bmp = x.bmp \/ open(x)]
                 [] ev = "drop" -> [x EXCEPT !.fly = FALSE,
                                             !.fo = IF x.fly THEN "stale" ELSE x.fo]
                 [] OTHER -> x]
    /\ leaf' = IF ev = "back" THEN NoLeaf ELSE leaf
    /\ edge' = IF ev = "hook" THEN NoLeaf ELSE edge
    /\ eva' = IF ev = "hook" THEN eva + 1 ELSE eva
    /\ UNCHANGED <<mode, now, cnt, evp, evs, h>>

\* Each request is owed its walk, its stream, its commit and its ticket's end; the evict its
\* steps.
Owers == {<<"ev", 0>>} \cup {<<"req", r>> : r \in Reqs}
Busy(o) ==
    IF o[1] = "ev" THEN ev # "idle"
    ELSE q[o[2]].ph \notin {"idle", "done", "gone"} \/ q[o[2]].tk \in {"rendering", "committing"}
OwedBy(o) ==
    \/ o[1] = "ev" /\ EvStep
    \/ o[1] = "req" /\ (CapFrees(o[2]) \/ Hears(o[2]) \/ AloneEnds(o[2]) \/ Headers(o[2]))
    \/ o[1] = "req" /\ \E end \in {"head", "late", "card"} : Close(o[2], end)
    \/ o[1] = "req" /\ (Body(o[2]) \/ LeafPut(o[2]) \/ TaskTimesOut(o[2]) \/ Kept(o[2]) \/ Re2(o[2]))

\* No evict out and no commit running.
Quiet == ev = "idle" /\ \A r \in Reqs : q[r].tk # "committing"

SettledWhole == S!SettledWhole(leaf.k /\ ~leaf.whole)
FirstNeverGranted == S!FirstNeverGranted(\E r \in Reqs : q[r].granted)
HasAllReads == S!HasAllReads(leaf.k /\ ~leaf.fv)
NoJoinerWaits ==
    \A r \in Reqs : V!NoJoinerWaits(q[r].ph = "wait" /\ q[q[r].on].ph \in {"stream", "done"}
                                                   /\ q[q[r].on].fly)
RendersBounded ==
    V!RendersBounded(cnt, Cardinality({r \in Reqs : q[r].tk \in {"rendering", "committing"}}), Cap)
CutNeverKept == V!CutNeverKept(leaf.k /\ leaf.cut)
ExpiredReplaced == V!ExpiredReplaced(h.blk)
NoGraftAfterClear ==
    \A r \in Reqs : V!NoGraftAfterClear(q[r].gold, Old(leaf) \/ Old(edge), Quiet)
CommitFenced == V!CommitFenced(h.late)
====

---- MODULE VaryTree ----
\* Core's vary store (packages/core/src/server/vary-store.ts: the walk, `get`, the flights, the
\* tickets and their one end, the running count, `evict`; vary-commit.ts: the commit behind
\* `CommitIO`), one resource of one store, walked by requests of one process while an app evicts
\* it from this process or from a second one that shares the backend.
\*
\* The resource reads one vary, `f`, with the values "a" and "b". Its tree is a node at the root
\* key that names `f`, and a leaf under each value; a page that read no keyed vary keeps one leaf
\* at the root key. A request comes with its value of `f`, or with none its owner can recompute
\* ("u", a first visit to a sticky assignment: a final miss, whose render decides "a"). It reads
\* the root key: a valid node sends it on to its value's leaf, a valid root leaf is a hit, and
\* anything else is a miss at the root. The leaf read is sent, lands and answers in steps of its
\* own, so a stale write a commit is taking back can land between them; `valid` refuses a leaf
\* while a ticket of the resource is retracting (committing, its fence moved), checked when the
\* read is sent and again when it answers. A miss passes the one cap (`STREAM_RENDERS_PER_KEY`
\* renders of a key in the process, `Cap`) before any ticket: at the cap it waits for one to
\* end and walks again. A final miss and a joiner released by a streamed opener's headers render
\* with a ticket of their own; any other miss joins the key's flight or opens it. A joiner hears
\* its flight: let go by an evict (STALE) it walks again; released at the headers it renders
\* alone; told nothing was stored it renders without a ticket; told what was stored it walks
\* again over the flight's own entries first, then the store.
\*
\* A ticket is made before its render, with the fence's stamp: the local world's key and, on a
\* shared backend, the evict mark. It is fresh while its stamp is unmoved, no evict of the
\* resource runs (this process's from its start, the other's from its mark, until the backend
\* evict answered), and no other ticket of the resource is taking a stale write back. A streamed page's headers leave first (the flight lands
\* `headersLeft` and lets its joiners go); then the render settles, synchronously with its last
\* chunk, with what it read: `f`, or no keyed vary (its schedule ended). A render whose walk is
\* not within its reads, or that left, stores nothing. The commit is a task of the ticket's
\* scope: its body checks the fence and the ttl, reads the root, plans every put whole and issues
\* them together (the node where the root is absent, and the leaf with `ifOlderThan: started`),
\* waits for them, and checks the fence again. Each put lands in a step of its own, and the
\* task's timeout may come at any point (the body then issues nothing more: `CommitIO`). The
\* wrapper records a stored outcome, says an unproved one, and takes the page back when a put may
\* have written: it evicts again now and once every put settled, and the page is retracting from
\* the first to the end of the second. The ticket's one end answers its flight (if still out),
\* gives its count back and is `ended`; the scope's 2x timeout ends a ticket whose puts are still
\* out, and its take-back (the store's, not the ticket's) goes on until they land.
\*
\* An evict marks the resource in `meta`, bumps the local fence, drops the resource's flights,
\* evicts at the backend and calls `evicted` (the edges' purge), in that order; one from the
\* second process marks and evicts the backend only. The mark says the evict runs until its
\* backend evict answered. The bump and the drop come in the same step as the mark's write
\* answering, as the code takes them (no await between them); on a backend that is not shared
\* there is no mark, and they come as the evict starts. A commit's evict again takes the same
\* path, in one step. An edge may fill from any valid leaf.
\*
\* The run starts in one of nine modes, each a backend and the app's moves it shows: "join" (a
\* strong, atomic, unshared backend; the page may stream, the visitor may leave, a visit may be a
\* final miss), "fail" (puts may fail or never answer, the commit's task may time out, the app may
\* evict by resource), "timeout" (the commit's task may time out; every visit has value "a"), "lag"
\* (reads may miss a completed put), "nocas" (no atomic compare: get-then-put, and a write of a
\* key within its rate gives false; the page streams), "evict" (evicted by resource in this process; every visit
\* has value "a"), "shared"
\* (a backend shared through the evict marks, evicted from either process, by resource or by
\* vary, with an edge; the page may stream), "time" (time passes, a deploy) and "share" (with
\* `Shares`: the region render cache's shared renders, `share`: a render is its flight's, so its
\* opener leaving while a call waits on it does not cut it, a call that waits may leave, and the
\* render is cut once its opener and every call waiting on it left; each call waiting is answered
\* with what it rendered when that is the same for it (it read no keyed vary past its walk); the
\* render's age counts from its settle; time passes). In "fail" and "shared" one request runs at a
\* time. Process 1's clock runs one tick ahead of process 2's.
\*
\* Not modelled: more than one vary or resource (another resource's leaf sits at the key a
\* colliding id would read), owners' `changesAt` and a node's own ttl, `stale-while-revalidate`,
\* the moved streak, the mark's TTL, its retries and its coalescing, `walk` (read-only), a request
\* that leaves while it waits, tickets in the second process, a store call that never answers
\* (its take-back keeps its page retracting until the store ends: a stated limit), and the modes'
\* moves together (each mode keeps the state small enough to check every order of its own moves).
EXTENDS Prelude, Planted, Integers

CONSTANTS MaxReqs, Cap, Ttl, MaxTime, Shares

Reqs == 1..MaxReqs
Keys == {"root", "a", "b"}
Modes == {"join", "fail", "lag", "nocas", "evict", "shared", "time", "timeout"}
             \cup (IF Shares THEN {"share"} ELSE {})

\* An entry at a key ("none", "node", "leaf"): the value vector a leaf was rendered for (v: "a",
\* "b", or "*" for a leaf at the root), its resource, build, read (its ticket's start), written,
\* expires, the evicts started when its render began (ep), whether its varies hold f (fv) and its
\* render read f (rf), whether it carries f's vary tag, whether its render was cut, the key its
\* ticket was capped under (ck), its writer, and the overlapping writes it is the last of, by the
\* key their tickets were capped under (n); pt, when it was in truth written (what `written` says
\* unless a bug says otherwise).
NoEntry == [k |-> "none", v |-> "-", res |-> "self", b |-> 0, rd |-> 0, wr |-> 0, ex |-> 0,
            ep |-> 0, fv |-> FALSE, rf |-> FALSE, tag |-> FALSE, cut |-> FALSE, ck |-> "-", w |-> 0,
            n |-> [c \in Keys |-> 0], pt |-> 0]

\* The other resource's leaf, at the key an id that collides with this one would read.
Other == [NoEntry EXCEPT !.k = "leaf", !.v = "*", !.res = "other", !.b = 1, !.ex = MaxTime + Ttl + 2]

\* f with g's fields beside its own.
Merge(f, g) == [k \in DOMAIN f \cup DOMAIN g |-> IF k \in DOMAIN f THEN f[k] ELSE g[k]]

\* A request: ph ("idle", "lsent": its leaf read out, "lland": landed, "cap": waiting at the cap,
\* "wait": joined a flight, "render": rendering with a ticket, "alone": rendering with none,
\* "done": answered, "gone": left); vec its value; w its walk so far, the flight and cap key
\* ("root", or the value); snap what its leaf read landed on; taint: a ticket retracted as the read
\* was sent; on: the opener it joined; rel: released at the headers; fin: a final miss; lge: let
\* go by an evict whose bump was still to come; early: a ticket opened so; arr: came after an
\* evict answered; via ("hit", "join", "own"): how it was served, and of what it was served
\* (judged as it was): gok, its own value's; gown, its own resource's; gold, from before the evict
\* it came after; gearly, by a joined flight whose puts were still out; sv and grd, when it was
\* served and when that copy's render read its data (0 for its own render); js: joined a flight
\* that stored a valid copy of its own value, with nothing taken out since.
\* Its ticket: tk ("none", "rendering", "committing", "ended"); op: it opened a flight; fly: that
\* flight is still out; fo: the flight's answer ("none", "hl", "null", "entry", "stale"); oe, onode:
\* the answer holds the leaf, the node; hl: its headers left; st: its start; tep: evicts started
\* then; bmp, mvd: the local fence bumped, the mark moved, since its stamp; cut: its visitor left;
\* rds: what its render read ("f", "none"); kf: f is in the keys it writes; bp: the commit's body
\* ("body", "puts", "done"); res: what the body found; cp: the wrapper ("run", "re1", "wait",
\* "re2"); oc: how the commit ended; task: the commit's task live; pn, pl: the node's and the
\* leaf's put ("-", "out", "true", "false", "nw": NotWritten, "unk": an unknown rejection); said:
\* vary_commit_unproved said; pnode, plf, plk: the plan (a node, the leaf and its key); rend: its
\* render settled whole and storable; dis: something took entries out since; wl: the leaf its put
\* wrote; wx: a later put wrote that leaf's key, or its commit was stored while an evict of the
\* second process had started and not yet marked (which nothing in this process can see); rt: when
\* its render read its data (its start, or in "share" its settle); sa: what its ended shared render
\* answers the calls waiting on it ("-": none, "no": not the same for them, else the value of the
\* copy, "*" for one that read no keyed vary). A request holds rt and sa only with Shares.
Fields == [ph |-> "idle", vec |-> "-", w |-> "root", snap |-> NoEntry, taint |-> FALSE, on |-> 0,
           rel |-> FALSE, fin |-> FALSE, lge |-> FALSE, early |-> FALSE, arr |-> FALSE,
           via |-> "-", gok |-> TRUE, gown |-> TRUE, gold |-> FALSE, gearly |-> FALSE, sv |-> 0,
           grd |-> 0, js |-> FALSE,
           tk |-> "none", op |-> FALSE, fly |-> FALSE, fo |-> "none", oe |-> FALSE, onode |-> FALSE,
           hl |-> FALSE, st |-> 0, tep |-> 0, bmp |-> FALSE, mvd |-> FALSE, cut |-> FALSE,
           rds |-> "-", kf |-> FALSE, bp |-> "-", res |-> "-", cp |-> "-", oc |-> "-", task |-> TRUE,
           pn |-> "-", pl |-> "-", said |-> FALSE, pnode |-> FALSE, plf |-> NoEntry, plk |-> "-",
           rend |-> FALSE, dis |-> FALSE, wl |-> NoEntry, wx |-> FALSE]
Idle == IF Shares THEN Merge(Fields, [rt |-> 0, sa |-> "-"]) ELSE Fields

\* y with its rt and sa set (a request holds them only with Shares, so a run without it draws the
\* states it drew before).
WithShare(y, rt, sa) == IF Shares THEN [y EXCEPT !.rt = rt, !.sa = sa] ELSE y

\* When x's render read its data, and what its ended shared render answers ("-" without Shares).
Read(x) == IF mode = "share" THEN x.rt ELSE x.st
Answers(y) == IF Shares THEN y.sa ELSE "-"

\* mode, streamed (the page streams), now (process 2's clock; process 1's is one ahead), build;
\* be: the backend by key; markT: the clock time the last mark was written at; cnt: each key's
\* running count; ev, evp, evk: the app's evict (its step, its process, by resource or by vary);
\* evr: it runs where process 1 can see it (Running, below);
\* evs, eva: evicts started, answered; edge: the edge's copy; h: what the run has seen (a cascade,
\* a put after its task, a second overlapping write, a put refused by an older leaf).
VARIABLES mode, streamed, now, build, be, markT, cnt, ev, evp, evk, evr, evs, eva, edge, h, q

vars == <<mode, streamed, now, build, be, markT, cnt, ev, evp, evk, evr, evs, eva, edge, h, q>>

P == INSTANCE VaryTreePromise

Init ==
    /\ mode \in Modes
    /\ streamed \in CASE mode \in {"join", "shared"} -> BOOLEAN
                      [] mode = "nocas" -> {TRUE}
                      [] OTHER -> {FALSE}
    /\ now = 0
    /\ build = 1
    /\ be = [k \in Keys |-> NoEntry]
    /\ markT = 0
    /\ cnt = [k \in Keys |-> 0]
    /\ ev = "idle"
    /\ evp = 1
    /\ evk = "res"
    /\ evr = FALSE
    /\ evs = 0
    /\ eva = 0
    /\ edge = NoEntry
    /\ h = [casc |-> FALSE, late |-> FALSE, dup |-> FALSE, blk |-> FALSE]
    /\ q = [r \in Reqs |-> Idle]

Clock1 == now + 1

\* The backend is shared with a second process, through the evict marks.
Shared == mode = "shared"
Clock2 == now

Own(x) == IF x.vec = "u" THEN "a" ELSE x.vec

\* The key a value's leaf is at (with leaf_by_path, the path alone: every value's at one).
LK(v) == IF Bug("leaf_by_path") THEN "a" ELSE v

\* `valid`: this build, and now < expires (with expiry_by_native_ttl, whatever the backend keeps).
Valid(e) == e.k # "none" /\ e.b = build /\ (Clock1 < e.ex \/ Bug("expiry_by_native_ttl"))

\* What the root key holds (with remote_id_collides, an id that collides with another
\* resource's reads its leaf there).
RootNow == IF Bug("remote_id_collides") /\ be["root"].k = "none" THEN Other ELSE be["root"]

\* What a read of e may answer: a backend whose reads lag may miss a completed put.
LagRead(e) == IF mode = "lag" /\ e.k # "none" THEN {e, NoEntry} ELSE {e}

\* The evict's steps, in order: process 1 marks, then bumps and drops in the same step ("mbd"),
\* evicts the backend and calls `evicted` (on a backend that is not shared, the bump and the drop
\* are taken as it starts, `Fused`); process 2 marks, evicts the backend and calls `evicted` (with
\* flights_dropped_before_mark, process 1 drops first, then marks and bumps, "mb"; with
\* mark_after_backend_evict, the backend first).
Order(p) ==
    IF p = 2
    THEN IF Bug("mark_after_backend_evict") THEN <<"back", "mark", "hook">>
         ELSE <<"mark", "back", "hook">>
    ELSE IF Bug("flights_dropped_before_mark") THEN <<"drop", "mb", "back", "hook">>
    ELSE IF Bug("mark_after_backend_evict") THEN <<"back", "mbd", "hook">>
    ELSE IF Shared THEN <<"mbd", "back", "hook">>
    ELSE <<"back", "hook">>

\* Process 1's evict on a backend that is not shared bumps and drops as it starts.
Fused(p) ==
    p = 1 /\ ~Shared /\ ~Bug("flights_dropped_before_mark") /\ ~Bug("mark_after_backend_evict")

\* What an evict step s of process p does: s itself, or the steps it takes together.
Does(s, t) ==
    s = t \/ (s = "mb" /\ t \in {"mark", "bump"}) \/ (s = "mbd" /\ t \in {"mark", "bump", "drop"})

\* The stamp of o's ticket moved: its local stamp, or the mark as it read it (with
\* mark_compared_by_clock, the mark moved only when written at a later clock time than its start).
Moved(o) ==
    LET x == q[o] IN x.bmp \/ (x.mvd /\ (~Bug("mark_compared_by_clock") \/ markT > x.st))

\* A ticket of the resource is taking a stale write back: committing, its stamp moved, or its
\* take-back is out (from its first evict again to its second, past the ticket's end).
TakingBack(o) == (q[o].tk = "committing" /\ Moved(o)) \/ q[o].cp = "wait"
Retracting == \E o \in Reqs : TakingBack(o)

\* An evict of the resource is running where process 1 can see it (evr): its own, from its start
\* until its backend evict answered; the second process's, from its mark until its backend evict
\* answered (the mark says it runs until then).
Running == evr

\* The ticket of o is fresh: its stamp unmoved, no evict of the resource running (with
\* fresh_during_clear, whatever runs), and no other ticket of it taking a stale write back (with
\* fresh_during_takeback, whatever the others do): a running evict or a take-back may land after
\* o's puts and take them out. With put_after_evict_during_stream, a ticket whose flight landed at
\* its headers is fenced by its flight alone, which the evict no longer finds.
Fresh(o) ==
    LET x == q[o] IN
    \/ Bug("put_after_evict_during_stream") /\ x.op /\ x.hl
    \/ /\ ~Moved(o)
       /\ ~Running \/ Bug("fresh_during_clear")
       /\ ~(\E p \in Reqs \ {o} : TakingBack(p)) \/ Bug("fresh_during_takeback")

\* The flight of o is out at key k (with flight_by_key, any flight of the resource).
Flying(o, k) == q[o].fly /\ (q[o].w = k \/ Bug("flight_by_key"))

\* `ifOlderThan: st`: no entry, another build's, or one written before st (with
\* expired_leaf_kept, `ifAbsent`: only no entry or another build's).
Older(e, st) == e.k = "none" \/ e.b # build \/ (e.wr < st /\ ~Bug("expired_leaf_kept"))

\* The render's own answer, fresh.
OwnRender(x) == [NoEntry EXCEPT !.k = "leaf", !.v = Own(x), !.rd = Clock1, !.ep = evs, !.b = build]

\* A copy from before the app's evict, that the evict reaches.
Old(e) == e.k = "leaf" /\ e.ep < evs /\ (evk = "res" \/ e.rf)

\* What a request served e becomes.
Served(x, e, how) ==
    [x EXCEPT !.ph = "done", !.via = how, !.gok = e.v \in {"*", Own(x)}, !.gown = e.res = "self",
              !.gold = x.arr /\ Old(e),
              !.gearly = how = "join" /\ (q[x.on].pn = "out" \/ q[x.on].pl = "out"),
              !.sv = IF how = "own" THEN 0 ELSE Clock1, !.grd = IF how = "own" THEN 0 ELSE e.rd,
              !.snap = NoEntry, !.taint = FALSE, !.arr = FALSE, !.on = 0]

\* What x's shared render answers the calls waiting on it: its copy when it read no keyed vary
\* past its walk (with shares_unlike, whatever it read), else nothing ("no").
Same(x) ==
    IF x.rds = "none" THEN "*"
    ELSE IF x.rds = "f" /\ (x.w # "root" \/ Bug("shares_unlike")) THEN Own(x)
    ELSE "no"

\* The calls waiting on o's flight.
Waiters(o) == {p \in Reqs : q[p].ph = "wait" /\ q[p].on = o}

\* x ends its ticket with outcome oc: its flight answered if still out (with
\* cut_opener_flight_unsettled, a cut one's left out), its count given back. What only the
\* ticket's commit read is forgotten; its flight's answer is kept for its joiners.
Ended(x, oc, cut) ==
    LET answer == x.fly /\ ~(cut /\ Bug("cut_opener_flight_unsettled"))
    IN WithShare(
       [x EXCEPT !.tk = "ended", !.oc = oc, !.cp = "-", !.bp = "-", !.st = 0, !.tep = 0,
                 !.bmp = FALSE, !.mvd = FALSE, !.rds = "-", !.kf = FALSE, !.res = "-",
                 !.pn = "-", !.pl = "-", !.pnode = FALSE, !.op = FALSE, !.hl = FALSE,
                 !.task = TRUE, !.cut = FALSE, !.fin = FALSE,
                 !.fly = IF answer THEN FALSE ELSE x.fly,
                 !.fo = IF answer THEN (IF oc = "stored" THEN "entry" ELSE "null") ELSE x.fo,
                 !.oe = IF answer THEN oc = "stored" /\ x.pl = "true" ELSE x.oe,
                 !.onode = IF answer THEN oc = "stored" /\ x.pn = "true" ELSE x.onode],
       0, IF mode = "share" /\ ~cut THEN Same(x) ELSE "-")

\* r, as x, takes a ticket under key k (opening its flight when f).
Open(r, x, f) ==
    /\ q' = [q EXCEPT ![r] =
               WithShare(
               [x EXCEPT !.ph = "render", !.tk = "rendering", !.op = f, !.fly = f, !.fo = "none",
                         !.hl = FALSE, !.st = Clock1, !.tep = evs,
                         !.bmp = FALSE, !.mvd = FALSE,
                         !.cut = FALSE, !.early = x.lge /\ ev \in {"mark", "bump", "mb", "mbd"},
                         !.lge = FALSE,
                         !.task = TRUE, !.said = FALSE, !.dis = FALSE],
               Clock1, "-")]
    /\ cnt' = [cnt EXCEPT ![x.w] = @ + 1]

\* r, as x, missed at key k: the one cap first (with opener_skips_cap, only for a released joiner;
\* with joiners_unbounded, not for one), then a ticket alone for a final miss or a released
\* joiner, else the key's flight, joined or opened.
Miss(r, x0, k, fin) ==
    LET x == [x0 EXCEPT !.w = k, !.fin = fin, !.snap = NoEntry, !.taint = FALSE]
        capped == IF Bug("opener_skips_cap") THEN x.rel
                  ELSE IF Bug("joiners_unbounded") THEN ~x.rel
                  ELSE TRUE
    IN
    IF capped /\ cnt[k] >= Cap
    THEN /\ q' = [q EXCEPT ![r] = [x EXCEPT !.ph = "cap"]]
         /\ UNCHANGED cnt
    ELSE IF fin \/ x.rel
    THEN Open(r, [x EXCEPT !.rel = FALSE], FALSE)
    ELSE IF \E o \in Reqs : Flying(o, k)
    THEN /\ q' = [q EXCEPT ![r] = [x EXCEPT !.ph = "wait",
                                            !.on = CHOOSE o \in Reqs : Flying(o, k)]]
         /\ UNCHANGED cnt
    ELSE Open(r, x, TRUE)

\* r, as x, sends its read of value v's leaf.
Send(r, x, v) ==
    /\ q' = [q EXCEPT ![r] = [x EXCEPT !.ph = "lsent", !.w = v, !.taint = Retracting]]
    /\ UNCHANGED cnt

Hit(r, x, e, how) ==
    /\ q' = [q EXCEPT ![r] = Served(x, e, how)]
    /\ UNCHANGED cnt

\* r, as x, read the root key and found e.
AtRoot(r, x, e) ==
    IF e.k = "node" /\ Valid(e)
    THEN IF x.vec = "u" THEN Miss(r, x, "root", TRUE) ELSE Send(r, x, x.vec)
    ELSE IF e.k = "leaf" /\ Valid(e) /\ ~Retracting
    THEN Hit(r, x, e, "hit")
    ELSE Miss(r, x, "root", FALSE)

\* r, as x, walks again from its walk so far, over the store.
Rewalk(r, x) ==
    IF x.w = "root" THEN \E e \in LagRead(RootNow) : AtRoot(r, x, e) ELSE Send(r, x, x.w)

\* How many requests come in a mode.
Room == CASE mode \in {"fail", "shared"} -> 1
          [] mode = "share" -> 2
          [] mode = "nocas" -> 3
          [] OTHER -> 2

Globals == <<mode, streamed, now, build, be, markT, ev, evp, evk, evr, evs, eva, edge, h>>

\* A request comes, with its value of f, and reads the root key. Requests come in turn, each after
\* the one before it (the first after the last): they are alike, so every order of arrivals is one
\* of these under a renaming, and each request still comes first, second or third.
Get(r, v) ==
    /\ q[r].ph = "idle"
    /\ (\A o \in Reqs : q[o].ph = "idle") \/ q[IF r = 1 THEN MaxReqs ELSE r - 1].ph # "idle"
    /\ v = "u" => mode = "join"
    /\ mode \in {"evict", "nocas", "time", "timeout"} => v = "a"
    /\ Cardinality({o \in Reqs : q[o].ph # "idle"}) < Room
    /\ \E e \in LagRead(RootNow) : AtRoot(r, [q[r] EXCEPT !.vec = v, !.arr = eva > 0], e)
    /\ UNCHANGED Globals

\* r's visitor leaves while it renders: the request scope closes its ticket (with left_kept, the
\* render goes on as if whole). A shared render goes on while a call waits on it.
Leave(r) ==
    /\ mode \in {"join", "share"}
    /\ q[r].tk = "rendering"
    /\ q[r].ph = "render"
    /\ IF mode = "share" /\ Waiters(r) # {}
       THEN /\ q' = [q EXCEPT ![r].ph = "gone"]
            /\ UNCHANGED cnt
       ELSE IF Bug("left_kept")
       THEN /\ q' = [q EXCEPT ![r].ph = "gone", ![r].cut = TRUE]
            /\ UNCHANGED cnt
       ELSE /\ q' = [q EXCEPT ![r] = Ended([q[r] EXCEPT !.ph = "gone", !.cut = TRUE], "-", TRUE)]
            /\ cnt' = [cnt EXCEPT ![q[r].w] = @ - 1]
    /\ UNCHANGED Globals

\* r, waiting on a shared render, leaves: the render is cut once its opener left too and no other
\* call waits on it.
WaitLeaves(r) ==
    LET o == q[r].on
        last == q[o].ph = "gone" /\ q[o].tk = "rendering" /\ Waiters(o) = {r}
    IN
    /\ mode = "share"
    /\ q[r].ph = "wait"
    /\ IF last
       THEN /\ q' = [q EXCEPT ![r].ph = "gone", ![r].on = 0,
                              ![o] = Ended([q[o] EXCEPT !.cut = TRUE], "-", TRUE)]
            /\ cnt' = [cnt EXCEPT ![q[o].w] = @ - 1]
       ELSE /\ q' = [q EXCEPT ![r].ph = "gone", ![r].on = 0]
            /\ UNCHANGED cnt
    /\ UNCHANGED Globals

\* The app evicts the resource (or every leaf that read f), from process p.
EvictStarts(p, k) ==
    /\ mode = "shared" \/ (mode \in {"evict", "fail"} /\ p = 1 /\ k = "res")
    /\ ev = "idle"
    /\ evs = 0
    /\ ev' = Order(p)[1]
    /\ evp' = p
    /\ evr' = (p = 1)
    /\ evk' = k
    /\ evs' = 1
    /\ q' = [o \in Reqs |->
               LET x == q[o]
                   open == x.tk \in {"rendering", "committing"}
               IN IF Fused(p)
                  THEN [x EXCEPT !.dis = TRUE, !.js = FALSE, !.bmp = x.bmp \/ open, !.fly = FALSE,
                                 !.fo = IF x.fly THEN "stale" ELSE x.fo]
                  ELSE [x EXCEPT !.dis = TRUE, !.js = FALSE]]
    /\ UNCHANGED <<mode, streamed, now, build, be, markT, cnt, eva, edge, h>>

\* The edge fills from the leaf at key k.
EdgeFill(k) ==
    /\ mode = "shared"
    /\ edge.k = "none"
    /\ be[k].k = "leaf"
    /\ Valid(be[k])
    /\ edge' = be[k]
    /\ UNCHANGED <<mode, streamed, now, build, be, markT, cnt, ev, evp, evk, evr, evs, eva, h, q>>

\* A tick passes.
Tick ==
    /\ mode \in {"time", "share"}
    /\ now < MaxTime
    /\ now' = now + 1
    /\ q' = [o \in Reqs |-> [q[o] EXCEPT !.dis = TRUE, !.js = FALSE]]
    /\ UNCHANGED <<mode, streamed, build, be, markT, cnt, ev, evp, evk, evr, evs, eva, edge, h>>

\* A new build deploys.
Deploy ==
    /\ mode = "time"
    /\ build = 1
    /\ build' = 2
    /\ q' = [o \in Reqs |-> [q[o] EXCEPT !.dis = TRUE, !.js = FALSE]]
    /\ UNCHANGED <<mode, streamed, now, be, markT, cnt, ev, evp, evk, evr, evs, eva, edge, h>>

App ==
    \/ \E r \in Reqs, v \in {"a", "b", "u"} : Get(r, v)
    \/ \E r \in Reqs : Leave(r)
    \/ \E r \in Reqs : WaitLeaves(r)
    \/ \E p \in {1, 2}, k \in {"res", "vary"} : EvictStarts(p, k)
    \/ \E k \in Keys : EdgeFill(k)
    \/ Tick
    \/ Deploy

\* r's leaf read lands.
LeafLands(r) ==
    /\ q[r].ph = "lsent"
    /\ \E e \in LagRead(be[LK(q[r].w)]) :
           q' = [q EXCEPT ![r].ph = "lland", ![r].snap = e]
    /\ UNCHANGED cnt
    /\ UNCHANGED Globals

\* r's leaf read answers: a valid leaf of its walk is a hit unless a ticket retracts now or did
\* as the read was sent (with retract_checked_late, only now).
LeafAnswers(r) ==
    LET x == q[r]
        e == x.snap
    IN
    /\ x.ph = "lland"
    /\ IF /\ e.k = "leaf"
          /\ Valid(e)
          /\ e.fv
          /\ ~Retracting
          /\ (~x.taint \/ Bug("retract_checked_late"))
       THEN Hit(r, x, e, "hit")
       ELSE Miss(r, x, x.w, FALSE)
    /\ UNCHANGED Globals

\* r, at the cap, hears a render of its key end, and walks again.
CapFrees(r) ==
    /\ q[r].ph = "cap"
    /\ cnt[q[r].w] < Cap
    /\ Rewalk(r, [q[r] EXCEPT !.rel = FALSE])
    /\ UNCHANGED Globals

\* A shared render's answer, as a call waiting on it is served it: rendered since the last evict
\* began (an evict drops the flights it finds), its data read now.
ShareOf(y) == [NoEntry EXCEPT !.k = "leaf", !.v = Answers(y), !.rd = Clock1, !.ep = evs, !.b = build]

\* r hears the flight it joined.
Hears(r) ==
    LET x == q[r]
        o == x.on
        y == q[o]
        own == y.oe /\ Valid(y.plf) /\ x.vec # "u" /\ y.plf.v \in {"*", x.vec}
    IN
    /\ x.ph = "wait"
    /\ y.fo # "none"
    /\ CASE y.fo = "stale" -> Rewalk(r, x)
         [] y.fo = "hl" -> Miss(r, [x EXCEPT !.rel = TRUE], x.w, FALSE)
         [] y.fo \in {"null", "entry"} /\ Answers(y) \notin {"-", "no"} -> Hit(r, x, ShareOf(y), "join")
         [] y.fo = "null" /\ Answers(y) \in {"-", "no"} -> /\ q' = [q EXCEPT ![r].ph = "alone"]
                                                  /\ UNCHANGED cnt
         [] y.fo = "entry" /\ Answers(y) \in {"-", "no"} ->
              LET z == [x EXCEPT !.js = own] IN
              IF Bug("join_serves_opener") THEN Hit(r, z, y.plf, "join")
              ELSE IF Bug("rewalk_reads_store") THEN Rewalk(r, z)
              ELSE IF y.oe /\ Valid(y.plf) /\ y.plk = "root" /\ x.w = "root"
              THEN Hit(r, z, y.plf, "join")
              ELSE IF x.w = "root" /\ ~y.onode
              THEN \E e \in LagRead(RootNow) : AtRoot(r, z, e)
              ELSE IF x.vec = "u" THEN Miss(r, z, "root", TRUE)
              ELSE IF y.oe /\ Valid(y.plf) /\ y.plk = LK(Own(x)) THEN Hit(r, z, y.plf, "join")
              ELSE Send(r, z, Own(x))
    /\ UNCHANGED Globals

\* r's render with no ticket ends: its visitor gets it, and nothing is stored.
AloneEnds(r) ==
    /\ q[r].ph = "alone"
    /\ Hit(r, q[r], OwnRender(q[r]), "own")
    /\ UNCHANGED Globals

\* r's streamed render sends its headers: its flight lands for its joiners (with
\* streamed_joiner_waits, it stays out until the render ends).
HeadersLeave(r) ==
    LET x == q[r] IN
    /\ x.tk = "rendering"
    /\ streamed
    /\ ~x.hl
    /\ IF x.fly /\ ~Bug("streamed_joiner_waits")
       THEN q' = [q EXCEPT ![r].hl = TRUE, ![r].fly = FALSE, ![r].fo = "hl"]
       ELSE q' = [q EXCEPT ![r].hl = TRUE]
    /\ UNCHANGED cnt
    /\ UNCHANGED Globals

\* r's render settles, synchronously with its last chunk, having read rd: its visitor has it. A
\* render whose walk is not within the keys it read stores nothing, and its ticket ends; else the
\* commit starts (with streamed_leaf_head_reads, a streamed page keys on its head's reads alone,
\* and f is read after the head; with final_miss_unstored, a final miss stores nothing; with
\* stream_count_leaks, the count is given back here too).
Settle(r, rd) ==
    LET x == q[r]
        kf == rd = "f" /\ ~(streamed /\ Bug("streamed_leaf_head_reads"))
        storable == kf \/ x.w = "root"
        commit == storable /\ ~(x.fin /\ Bug("final_miss_unstored"))
        y0 == [IF x.ph = "render" THEN Served(x, OwnRender(x), "own") ELSE x
                 EXCEPT !.rds = rd, !.kf = kf, !.rend = storable]
        y == IF mode = "share" THEN [y0 EXCEPT !.rt = Clock1] ELSE y0
        leak == IF Bug("stream_count_leaks") THEN 1 ELSE 0
    IN
    /\ x.tk = "rendering"
    /\ ~streamed \/ x.hl
    /\ rd = "none" => mode \in {"join", "shared", "share"} /\ x.vec # "u"
    /\ IF commit
       THEN /\ q' = [q EXCEPT ![r] = [y EXCEPT !.tk = "committing", !.bp = "body", !.cp = "run",
                                               !.res = "-", !.oc = "-", !.pn = "-", !.pl = "-"]]
            /\ cnt' = [cnt EXCEPT ![x.w] = @ - leak]
       ELSE /\ q' = [q EXCEPT ![r] = Ended(y, "-", FALSE)]
            /\ cnt' = [cnt EXCEPT ![x.w] = @ - 1 - leak]
    /\ UNCHANGED Globals

\* The commit's body, up to its puts: a task that ended issues nothing (with commit_unguarded,
\* the body holds the backend and goes on); the fence, the ttl and a read that fails stop it;
\* else it reads the root, plans every put whole and issues them together (with
\* settle_before_put, the flight is answered with them now). The plan: a node at the root where
\* none is valid or the valid one ends before the leaf (with stale_blocks_graft, where none is at
\* all),
\* and the leaf with `ifOlderThan: started`, its vary tag (with tags_after_put, added after the
\* put went), read at its start and ending at start plus ttl (with aged_from_put, at the put plus
\* ttl), written now (with written_from_read, at its start). Without an atomic compare, the
\* compare is a get before the put.
Body(r, out) ==
    LET x == q[r]
        v == Own(x)
        plk == IF x.w = "root" /\ ~x.kf THEN "root" ELSE LK(v)
        plf == [k |-> "leaf", v |-> IF plk = "root" THEN "*" ELSE v, res |-> "self", b |-> build,
                rd |-> Read(x), wr |-> IF Bug("written_from_read") THEN x.st ELSE Clock1,
                ex |-> IF Bug("aged_from_put") THEN Clock1 + Ttl ELSE Read(x) + Ttl, ep |-> x.tep,
                fv |-> plk # "root", rf |-> x.rds = "f",
                tag |-> plk # "root" /\ ~Bug("tags_after_put"), cut |-> x.cut, ck |-> x.w, w |-> r,
                n |-> [c \in Keys |-> 0], pt |-> Clock1]
        \* (a valid node that ends before the leaf is written again, so the leaf is reachable for
        \* as long as it is kept)
        absent == IF Bug("stale_blocks_graft") THEN be["root"].k = "none"
                  ELSE ~Valid(be["root"]) \/ (be["root"].k = "node" /\ be["root"].ex < plf.ex)
        pnode == plk # "root" /\ absent
        early == Bug("settle_before_put") /\ x.fly
    IN
    /\ x.bp = "body"
    /\ out = "failed" => mode = "fail"
    /\ IF ~x.task /\ ~Bug("commit_unguarded")
       THEN q' = [q EXCEPT ![r].bp = "done"]
       ELSE IF out = "failed"
       THEN q' = [q EXCEPT ![r].bp = "done", ![r].res = "failed"]
       ELSE IF ~Fresh(r)
       THEN q' = [q EXCEPT ![r].bp = "done", ![r].res = "moved"]
       ELSE IF Clock1 - Read(x) >= Ttl
       THEN q' = [q EXCEPT ![r].bp = "done", ![r].res = "expired"]
       ELSE q' = [q EXCEPT ![r] =
                    [x EXCEPT !.bp = "puts", !.plk = plk, !.pnode = pnode, !.plf = plf,
                              !.pn = IF pnode THEN "out" ELSE "-",
                              !.pl = IF mode = "nocas" /\ ~Older(be[plk], x.st) THEN "false"
                                     ELSE "out",
                              !.fly = IF early THEN FALSE ELSE x.fly,
                              !.fo = IF early THEN "entry" ELSE x.fo,
                              !.oe = IF early THEN TRUE ELSE x.oe,
                              !.onode = IF early THEN pnode ELSE x.onode]]
    /\ h' = IF /\ ~x.task
               /\ Bug("commit_unguarded")
               /\ out = "ok"
               /\ Fresh(r)
               /\ Clock1 - Read(x) < Ttl
            THEN [h EXCEPT !.late = TRUE] ELSE h
    /\ UNCHANGED cnt
    /\ UNCHANGED <<mode, streamed, now, build, be, markT, ev, evp, evk, evr, evs, eva, edge>>

\* r's node put lands, a plain put (with whole_tree_rewrite, the tree is one entry: writing it
\* drops the leaves of the other values).
NodePut(r) ==
    LET x == q[r]
        node == [NoEntry EXCEPT !.k = "node", !.b = x.plf.b, !.wr = x.plf.wr, !.ex = x.plf.wr + Ttl,
                                !.ep = x.plf.ep, !.pt = x.plf.pt]
        drops(k) == Bug("whole_tree_rewrite") /\ k \notin {"root", x.plk}
    IN
    /\ x.pn = "out"
    /\ be' = [k \in Keys |-> IF k = "root" THEN node ELSE IF drops(k) THEN NoEntry ELSE be[k]]
    /\ q' = [o \in Reqs |->
               LET z == IF o = r THEN [q[o] EXCEPT !.pn = "true"]
                        ELSE IF be["root"].k = "leaf" /\ be["root"].w = o
                        THEN [q[o] EXCEPT !.dis = TRUE]
                        ELSE q[o]
               IN [z EXCEPT !.wx = z.wx \/ (z.wl.k = "leaf" /\ z.plk = "root")]]
    /\ h' = IF \E k \in Keys : drops(k) /\ Valid(be[k]) THEN [h EXCEPT !.casc = TRUE] ELSE h
    /\ UNCHANGED cnt
    /\ UNCHANGED <<mode, streamed, now, build, markT, ev, evp, evk, evr, evs, eva, edge>>

\* r's leaf put answers how: it lands (the backend compares, unless it has no atomic compare),
\* or the backend refuses it at its key's write rate, or it fails knowing it wrote nothing
\* (NotWritten), or with an unknown outcome, landed or not.
LeafPut(r, how) ==
    LET x == q[r]
        old == be[x.plk]
        writes == how \in {"lands", "unk_landed"} /\ (mode = "nocas" \/ Older(old, x.st))
        over == Valid(old) /\ old.k = "leaf" /\ old.pt >= x.st
    IN
    /\ x.pl = "out"
    /\ how \in {"nw", "unk_landed", "unk_lost"} => mode = "fail"
    /\ how = "rate" => mode = "nocas" /\ over
    /\ be' = IF writes
             THEN [be EXCEPT ![x.plk] =
                     [x.plf EXCEPT !.n = [IF over THEN old.n ELSE x.plf.n EXCEPT ![x.w] = @ + 1]]]
             ELSE be
    /\ q' = [o \in Reqs |->
               IF o = r
               THEN [q[o] EXCEPT !.pl = (CASE how = "lands" -> IF writes THEN "true" ELSE "false"
                                           [] how = "rate" -> "false"
                                           [] how = "nw" -> "nw"
                                           [] OTHER -> "unk"),
                                 !.wl = IF writes THEN x.plf ELSE @,
                                 !.wx = IF writes THEN FALSE ELSE @]
               ELSE [q[o] EXCEPT !.wx = @ \/ (writes /\ q[o].wl.k = "leaf" /\ q[o].plk = x.plk)]]
    /\ h' = [h EXCEPT !.dup = @ \/ (writes /\ over),
                      !.blk = @ \/ (how = "lands" /\ ~writes /\ old.k = "leaf" /\ old.pt < x.st)]
    /\ UNCHANGED cnt
    /\ UNCHANGED <<mode, streamed, now, build, markT, ev, evp, evk, evr, evs, eva, edge>>

\* The commit's task times out (COMMIT_TIMEOUT_MS).
TaskTimesOut(r) ==
    /\ mode \in {"fail", "timeout"}
    /\ q[r].tk = "committing"
    /\ q[r].cp = "run"
    /\ q[r].task
    /\ q[r].bp # "done"
    /\ q' = [q EXCEPT ![r].task = FALSE]
    /\ UNCHANGED cnt
    /\ UNCHANGED Globals

\* Whether a put of x wrote or may have: one that answered true, one with an unknown outcome, one
\* still out.
MayHaveWritten(x) == x.pn \in {"out", "true"} \/ x.pl \in {"out", "true", "unk"}

\* The commit's evict of its resource, in process 1, the evict's one path in one step: the mark,
\* the local fence, the flights, the backend and the edges (with reevict_skips_fence, the backend
\* and the edges alone; with reevict_unfanned, the backend alone). y is r's own record after it.
\* The evict of a commit that ended unproved also takes out a page a ticket beside it stored (wx:
\* a stated limit, said by vary_commit_unproved); one that moved cannot, since no ticket is fresh
\* while it retracts.
ReEvict(r, y) ==
    LET full == ~Bug("reevict_skips_fence")
        unproved == y.oc \in {"failed", "stale"}
    IN
    /\ be' = [k \in Keys |-> NoEntry]
    /\ edge' = IF Bug("reevict_unfanned") THEN edge ELSE NoEntry
    /\ markT' = IF Shared /\ full THEN Clock1 ELSE markT
    /\ q' = [o \in Reqs |->
               LET z == IF o = r THEN y ELSE q[o]
                   open == full /\ z.tk \in {"rendering", "committing"}
                   drop == full /\ z.fly
               IN [z EXCEPT !.bmp = z.bmp \/ open,
                            !.mvd = z.mvd \/ (open /\ Shared),
                            !.fly = z.fly /\ ~drop,
                            !.fo = IF drop THEN "stale" ELSE z.fo,
                            !.dis = TRUE, !.js = FALSE,
                            !.wx = z.wx \/ (unproved /\ z.tk = "ended")]]

\* An evict of the second process has started and not yet written its mark: nothing in this process
\* can see it.
Unmarked == evp = 2 /\ ev \in {"mark", "back"} /\ ~evr

\* The task ends and the wrapper hears it. A body whose puts all settled checks the fence again
\* (with fence_checked_before_puts_only, not), and a put that failed fails it; a task that timed
\* out is STALE. A stored commit is recorded and ends the ticket. Any other is said when unproved
\* (with unproved_commit_silent, only when a put may have written), and evicted again now when a
\* put may have written (with expired_render_reevicts, an expired render too; with
\* rate_refusal_reevicts, a put the backend refused too): a re-evict when no put may have written
\* is a cascade.
Kept(r) ==
    LET x == q[r]
        settled == x.pn # "out" /\ x.pl # "out"
        fenced == IF ~Fresh(r) /\ ~Bug("fence_checked_before_puts_only") THEN "moved"
                  ELSE IF x.pl \in {"nw", "unk"} THEN "failed"
                  ELSE "stored"
        oc == IF ~x.task THEN "stale" ELSE IF x.bp = "puts" THEN fenced ELSE x.res
        mw == MayHaveWritten(x) \/ (Bug("rate_refusal_reevicts") /\ x.pl \in {"false", "nw"})
        again == IF oc = "expired" THEN Bug("expired_render_reevicts") ELSE mw
        said == IF oc \in {"failed", "stale"} THEN mw \/ ~Bug("unproved_commit_silent") ELSE FALSE
    IN
    /\ x.tk = "committing"
    /\ x.cp = "run"
    /\ x.bp = "done" \/ ~x.task \/ (x.bp = "puts" /\ settled)
    /\ IF oc = "stored" \/ ~again
       THEN /\ q' = [q EXCEPT ![r] = Ended([x EXCEPT !.said = said, !.dis = x.dis \/ x.pl # "true",
                                                      !.wx = x.wx \/ (oc = "stored" /\ Unmarked)],
                                            oc, FALSE)]
            /\ cnt' = [cnt EXCEPT ![x.w] = @ - 1]
            /\ UNCHANGED <<be, edge, markT>>
       ELSE /\ ReEvict(r, [x EXCEPT !.said = said, !.oc = oc, !.cp = "wait"])
            /\ UNCHANGED cnt
    /\ h' = IF oc # "stored" /\ again /\ ~MayHaveWritten(x) THEN [h EXCEPT !.casc = TRUE] ELSE h
    /\ UNCHANGED <<mode, streamed, now, build, ev, evp, evk, evr, evs, eva>>

\* Every put the commit issued settled: it evicts again, and the take-back ends; its ticket ends
\* with it, unless its 2x bound ended it already.
Re2(r) ==
    LET x == q[r] IN
    /\ x.cp = "wait"
    /\ x.pn # "out"
    /\ x.pl # "out"
    /\ IF x.tk = "committing"
       THEN /\ ReEvict(r, Ended(x, x.oc, FALSE))
            /\ cnt' = [cnt EXCEPT ![x.w] = @ - 1]
       ELSE /\ ReEvict(r, [x EXCEPT !.cp = "-", !.pn = "-", !.pl = "-", !.st = 0])
            /\ UNCHANGED cnt
    /\ UNCHANGED h
    /\ UNCHANGED <<mode, streamed, now, build, ev, evp, evk, evr, evs, eva>>

\* The ticket's 2x bound comes with a put still out: the ticket ends, and its take-back goes on,
\* the page retracting, until the put lands and the second evict runs (with
\* takeback_ends_with_ticket, the second evict runs now and the take-back ends with the ticket, so
\* the put still out lands after it).
TwiceTimesOut(r) ==
    LET x == q[r]
        y == [Ended(x, x.oc, FALSE) EXCEPT !.pn = x.pn, !.pl = x.pl, !.st = x.st]
    IN
    /\ x.tk = "committing"
    /\ x.cp = "wait"
    /\ x.pn = "out" \/ x.pl = "out"
    /\ IF Bug("takeback_ends_with_ticket")
       THEN ReEvict(r, y)
       ELSE /\ q' = [q EXCEPT ![r] = [y EXCEPT !.cp = "wait"]]
            /\ UNCHANGED <<be, edge, markT>>
    /\ cnt' = [cnt EXCEPT ![x.w] = @ - 1]
    /\ UNCHANGED h
    /\ UNCHANGED <<mode, streamed, now, build, ev, evp, evk, evr, evs, eva>>

EvStep ==
    LET o == Order(evp)
        i == Pos(o, ev)
        later == IF i = Len(o) THEN "idle" ELSE o[i + 1]
        bumpLater == evp = 1 /\ \E j \in (i + 1)..Len(o) : Does(o[j], "bump")
        open(x) == x.tk \in {"rendering", "committing"}
        reached(e) == e.k # "none" /\ (evk = "res" \/ (e.k = "leaf" /\ e.tag))
    IN
    /\ ev # "idle"
    /\ ev' = later
    /\ markT' = IF Does(ev, "mark") THEN (IF evp = 1 THEN Clock1 ELSE Clock2) ELSE markT
    /\ evr' = IF ev = "back" THEN FALSE
             ELSE IF ev = "mark" /\ evp = 2 THEN Pos(o, "back") > i
             ELSE evr
    /\ q' = [r \in Reqs |->
               LET x == q[r]
                   x1 == IF Does(ev, "mark") THEN [x EXCEPT !.mvd = x.mvd \/ open(x)] ELSE x
                   x2 == IF Does(ev, "bump") THEN [x1 EXCEPT !.bmp = x1.bmp \/ open(x1)] ELSE x1
                   x3 == IF Does(ev, "drop")
                         THEN [x2 EXCEPT !.fly = FALSE,
                                         !.fo = IF x2.fly THEN "stale" ELSE x2.fo,
                                         !.lge = IF x2.ph = "wait" /\ q[x2.on].fly
                                                 THEN bumpLater ELSE x2.lge]
                         ELSE x2
               IN IF ev = "back" THEN [x3 EXCEPT !.dis = TRUE, !.js = FALSE] ELSE x3]
    /\ be' = IF ev = "back" THEN [k \in Keys |-> IF reached(be[k]) THEN NoEntry ELSE be[k]] ELSE be
    /\ edge' = IF ev = "hook" /\ reached(edge) THEN NoEntry ELSE edge
    /\ eva' = IF ev = "hook" THEN eva + 1 ELSE eva
    /\ UNCHANGED <<mode, streamed, now, build, cnt, evp, evk, evs, h>>

\* Each request is owed its walk, its render, its commit and its ticket's end; the app's evict
\* is owed its steps.
Owers == {<<"ev", 0>>} \cup {<<"req", r>> : r \in Reqs}

\* The walk reaches a copy of value v's page.
Reach(v) ==
    LET root == be["root"]
        ok(e) == e.b = build /\ Clock1 < e.ex
    IN \/ root.k = "leaf" /\ ok(root)
       \/ root.k = "node" /\ ok(root) /\ be[v].k = "leaf" /\ ok(be[v])
\* The key of x's leaf (a request that has not come yet: either).
LeafKey(x) == IF x.vec = "b" THEN "b" ELSE "a"
\* Something took entries out since x's ticket was made (an evict, a tick, a deploy, a node put
\* over its root leaf), its leaf's put was refused (a newer entry holds the key), or its commit
\* was refused for a reason.
Excused(x) == x.dis \/ x.oc \in {"moved", "expired", "failed", "stale"}

\* A request's walk, render, commit, put or take-back is out, or its render settled whole and
\* storable and the walk cannot reach a copy of its page, with nothing excusing it.
Busy(o) ==
    IF o[1] = "ev" THEN ev # "idle"
    ELSE LET x == q[o[2]] IN
         \/ x.ph \notin {"idle", "done", "gone"}
         \/ x.tk \in {"rendering", "committing"}
         \/ x.cp = "wait" \/ x.pn = "out" \/ x.pl = "out"
         \/ P!Rendered(x.rend, Reach(LeafKey(x)), Excused(x))
            /\ ~P!Hits(x.rend, Reach(LeafKey(x)), Excused(x))

OwedBy(o) ==
    \/ o[1] = "ev" /\ EvStep
    \/ o[1] = "req" /\ (LeafLands(o[2]) \/ LeafAnswers(o[2]) \/ CapFrees(o[2]) \/ Hears(o[2]))
    \/ o[1] = "req" /\ (AloneEnds(o[2]) \/ HeadersLeave(o[2]))
    \/ o[1] = "req" /\ \E rd \in {"f", "none"} : Settle(o[2], rd)
    \/ o[1] = "req" /\ \E out \in {"ok", "failed"} : Body(o[2], out)
    \/ o[1] = "req" /\ (NodePut(o[2]) \/ TaskTimesOut(o[2]))
    \/ o[1] = "req" /\ \E how \in {"lands", "rate", "nw", "unk_landed", "unk_lost"} : LeafPut(o[2], how)
    \/ o[1] = "req" /\ (Kept(o[2]) \/ Re2(o[2]) \/ TwiceTimesOut(o[2]))

\* No evict out, no commit running, and no put or take-back out.
Quiet ==
    /\ ev = "idle"
    /\ \A r \in Reqs : q[r].tk # "committing" /\ q[r].cp # "wait" /\ q[r].pn # "out" /\ q[r].pl # "out"

NeverWrongLeaf ==
    \A r \in Reqs : P!NeverWrongLeaf(q[r].ph = "done", q[r].gok)
LeafOwnsResource == \A r \in Reqs : P!LeafOwnsResource(q[r].ph = "done", q[r].gown)
JoinsItsWalk == \A r \in Reqs : P!JoinsItsWalk(q[r].ph = "wait" /\ q[q[r].on].w # q[r].w)
OnceUnderLag ==
    \A r \in Reqs : P!OnceUnderLag(q[r].js /\ (q[r].tk # "none" \/ q[r].ph = "alone"))
Once == P!Once(mode # "nocas" /\ h.dup)
ExpiredReplaced == P!ExpiredReplaced(h.blk)
WritesBounded == \A k, c \in Keys : P!WritesBounded(be[k].n[c], Cap)
NoCascade == P!NoCascade(h.casc)
NoGraftAfterClear ==
    \A r \in Reqs :
        P!NoGraftAfterClear(q[r].ph = "done" /\ q[r].gold,
                            (\E k \in Keys : Old(be[k])) \/ Old(edge), Quiet)
SettledAfterPuts ==
    \A r \in Reqs :
        P!SettledAfterPuts(q[r].gearly)
StreamedLeafHasAllReads ==
    \A k \in Keys : P!StreamedLeafHasAllReads(be[k].k = "leaf" /\ be[k].rf /\ ~be[k].fv)
NoJoinerWaits ==
    \A r \in Reqs : P!NoJoinerWaits(q[r].ph = "wait" /\ q[q[r].on].hl /\ q[q[r].on].fly)
RendersBounded ==
    \A k \in Keys :
        P!RendersBounded(cnt[k],
                         Cardinality({r \in Reqs : q[r].tk \in {"rendering", "committing"}
                                                   /\ q[r].w = k}),
                         Cap)
CutNeverKept == \A k \in Keys : P!CutNeverKept(be[k].k = "leaf" /\ be[k].cut)
CommitFenced == P!CommitFenced(h.late)
UnprovedSaid ==
    \A r \in Reqs :
        P!UnprovedSaid(q[r].tk = "ended" /\ q[r].oc \in {"failed", "stale"} /\ ~q[r].said)
WithinTtl ==
    \A r \in Reqs : P!WithinTtl(q[r].ph = "done" /\ q[r].via # "own", q[r].sv, q[r].grd, Ttl)
LetGoFresh == \A r \in Reqs : P!LetGoFresh(q[r].early)
Stored ==
    \A r \in Reqs :
        LET x == q[r]
            e == x.wl
            at == be[x.plk]
        IN P!Stored(/\ Quiet
                    /\ x.tk = "ended" /\ x.oc = "stored"
                    /\ e.k = "leaf" /\ ~x.wx /\ e.b = build /\ Clock1 < e.ex /\ ~Old(e),
                    at.k = "leaf" /\ at.pt = e.pt /\ at.rd = e.rd /\ at.v = e.v)
EventuallyHits ==
    \A r \in Reqs :
        P!Rendered(q[r].rend, Reach(LeafKey(q[r])), Excused(q[r]))
            ~> P!Hits(q[r].rend, Reach(LeafKey(q[r])), Excused(q[r]))
====

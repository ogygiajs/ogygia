---- MODULE RenderCache ----
\* The server's render cache (packages/core/src/server/render-cache.ts: cached_render, over a keyed
\* flights of @ogygia/machine). The calls ask one after another, all for one region and its props.
\* A call asks under a key, the visitor's session ("" for a visitor with none), cached or dynamic
\* (`cache` undefined or `ttl <= 0`; one dynamic call at most, as every dynamic call is alike, and
\* under the key "" only: but for `dynamic_joins` and `dynamic_kept`, none reads its key). A
\* dynamic call runs its own render, alone. A cached call whose key is kept is answered at once with
\* what is kept (a hit); one whose key is rendering joins that render; any other opens the key's
\* flight and runs its own render, the flight's. A call waiting on a flight may leave (its request's
\* signal aborts): it gives up at once, and the flight's render is aborted once no call waits on it,
\* and is then let go.
\*
\* A render is app code, and it ends (owed: what started ends) with HTML, HTML that read the visitor
\* (a cookie, a flag), no HTML (null), a throw, or HTML heavier than the whole cache. A flight's
\* render that ends answers every call waiting on it: a throw fails them all; HTML that read the
\* visitor under the key with no session (a read its key does not cover) goes to the call whose
\* render it is, and every other call waiting runs its own render, alone. What ends is kept for its
\* key when it is HTML, or HTML that read the visitor under a session, and no heavier than the cache;
\* past the cache's weight the least recently used entry goes. Every render weighs one unit (at least
\* its share of the bytes), and the cache holds `Max` units. Time passes a whole `ttl` at a time.
\* Each call is told what happened (`report`) as it ends with an answer or a failure: `hit`, `miss` or
\* `none`.
\*
\* Not modelled: `render_cache_clear` (a test and ops hook), the 500 entries (each render weighs at
\* least its share of the bytes, so the bytes bind first), a region or props apart from the session
\* (each is a key field of its own, as the session is), a call with no signal (it holds its flight
\* until it lands: Flights says so), a dynamic call that leaves (its own render goes on: no cache is
\* involved), page.data and page facts as reads a key does not cover (the visitor's read stands for
\* them: `unkeyed_read` treats them alike), and a deploy (the cache lives in the process's memory,
\* so a new build starts empty).
EXTENDS Prelude, Planted

CONSTANTS Sessions, MaxCalls, Max, Ttl

Calls == 1..MaxCalls
Keys == {""} \cup Sessions
Outcomes == {"html", "personal", "null", "throws", "over"}

\* asked: how many calls asked. st: each call ("idle", "waiting" on a flight, "alone" on its own
\* render, "done", "failed", "left"). key, dyn: what it asked for. waits: the call whose render it
\* waits on (0: none). run: its own render ("none", "shared": its flight's, "alone", "aborted",
\* "ended"); what: what that render ended with. flight: each key's flight, by the call whose render
\* it is (0: none). kept: each key's entry, by the call whose render it holds, and its age in ttls.
\* order: the keys kept, the least recently used first. got: what each call got (the render's
\* call, its outcome, its age), how: how it got it, told: what it was told.
VARIABLES asked, st, key, dyn, waits, run, what, flight, kept, order, got, how, told

vars == <<asked, st, key, dyn, waits, run, what, flight, kept, order, got, how, told>>

P == INSTANCE RenderCachePromise

NoKey == "none"
None == [by |-> 0, age |-> 0]
Nothing == [by |-> 0, kind |-> "none", age |-> 0]

Init ==
    /\ asked = 0
    /\ st = [c \in Calls |-> "idle"]
    /\ key = [c \in 0..MaxCalls |-> NoKey]
    /\ dyn = [c \in 0..MaxCalls |-> FALSE]
    /\ waits = [c \in Calls |-> 0]
    /\ run = [c \in Calls |-> "none"]
    /\ what = [c \in 0..MaxCalls |-> "none"]
    /\ flight = [k \in Keys |-> 0]
    /\ kept = [k \in Keys |-> None]
    /\ order = <<>>
    /\ got = [c \in Calls |-> Nothing]
    /\ how = [c \in Calls |-> "none"]
    /\ told = [c \in Calls |-> <<>>]

\* The cache's key of a call's key (with no_session_in_key, the region alone).
Slot(k) == IF Bug("no_session_in_key") THEN "" ELSE k

\* The weight kept: one unit an entry, and more than the whole cache for one too heavy.
Weight(kp) ==
    LET ks == {k \in Keys : kp[k] # None}
        over == {k \in ks : what[kp[k].by] = "over"}
    IN Cardinality(ks) + Max * Cardinality(over)

\* Who waits on the render of call r.
Waiters(r) == {c \in Calls : st[c] = "waiting" /\ waits[c] = r}

\* s used now: last in the order.
Used(s) == Append(SelectSeq(order, LAMBDA x : x # s), s)

\* The next call asks for key k, dynamic or cached.
Asks(k, dynamic) ==
    LET c == asked + 1
        s == Slot(k)
    IN
    /\ c <= MaxCalls
    /\ dynamic => \A d \in Calls : ~dyn[d]
    /\ asked' = c
    /\ key' = [key EXCEPT ![c] = k]
    /\ dyn' = [dyn EXCEPT ![c] = dynamic]
    /\ IF dynamic /\ ~(Bug("dynamic_joins") /\ flight[s] # 0)
       THEN /\ st' = [st EXCEPT ![c] = "alone"]
            /\ waits' = [waits EXCEPT ![c] = c]
            /\ run' = [run EXCEPT ![c] = "alone"]
            /\ UNCHANGED <<flight, kept, order, got, how, told>>
       ELSE IF ~dynamic /\ kept[s] # None /\ ~Bug("memo_ignored")
       THEN /\ st' = [st EXCEPT ![c] = "done"]
            /\ got' = [got EXCEPT ![c] = [by |-> kept[s].by, kind |-> what[kept[s].by],
                                          age |-> kept[s].age]]
            /\ how' = [how EXCEPT ![c] = "memo"]
            /\ told' = [told EXCEPT ![c] = <<"hit">>]
            /\ order' = Used(s)
            /\ UNCHANGED <<waits, run, flight, kept>>
       ELSE IF flight[s] # 0 /\ ~Bug("second_render") /\ ~Bug("rendering_alone")
       THEN /\ st' = [st EXCEPT ![c] = "waiting"]
            /\ waits' = [waits EXCEPT ![c] = flight[s]]
            /\ UNCHANGED <<run, flight, kept, order, got, how, told>>
       ELSE IF flight[s] # 0 /\ Bug("rendering_alone")
       THEN /\ st' = [st EXCEPT ![c] = "alone"]
            /\ waits' = [waits EXCEPT ![c] = c]
            /\ run' = [run EXCEPT ![c] = "alone"]
            /\ UNCHANGED <<flight, kept, order, got, how, told>>
       ELSE /\ st' = [st EXCEPT ![c] = "waiting"]
            /\ waits' = [waits EXCEPT ![c] = c]
            /\ run' = [run EXCEPT ![c] = "shared"]
            /\ flight' = [flight EXCEPT ![s] = c]
            /\ UNCHANGED <<kept, order, got, how, told>>
    /\ UNCHANGED what

\* Call c, waiting on a flight, leaves: it gives up at once, and the flight's render is aborted and
\* let go once no call waits on it (with first_leave_stops, at the first leave; with never_stops,
\* never: the flight stays out, and later calls join it).
Leaves(c) ==
    LET r == waits[c]
        rest == Waiters(r) \ {c}
        s == Slot(key[r])
        stops == IF Bug("first_leave_stops") THEN TRUE
                 ELSE IF Bug("never_stops") THEN FALSE
                 ELSE rest = {}
    IN
    /\ st[c] = "waiting"
    /\ st' = [st EXCEPT ![c] = "left"]
    /\ waits' = [waits EXCEPT ![c] = 0]
    /\ IF stops /\ run[r] = "shared"
       THEN /\ run' = [run EXCEPT ![r] = "aborted"]
            /\ flight' = IF flight[s] = r THEN [flight EXCEPT ![s] = 0] ELSE flight
       ELSE UNCHANGED <<run, flight>>
    /\ UNCHANGED <<asked, key, dyn, what, kept, order, got, how, told>>

\* What a flight's render that ended with o keeps for its key.
Keeps(k, o) ==
    \/ o = "html"
    \/ o = "personal" /\ (k # "" \/ Bug("keeps_personal_anon"))
    \/ o = "null" /\ Bug("keeps_null")
    \/ o = "throws" /\ Bug("keeps_failure")
    \/ o = "over" /\ Bug("keeps_over")

\* r's render, ended with o, is kept at s, used now; past the bound the least recently used entry
\* but it goes (with evicts_newest, the most recently used; with unbounded, none).
Store(s, r, o) ==
    LET kp == [kept EXCEPT ![s] = [by |-> r, age |-> 0]]
        used == Used(s)
        room == Weight(kp) > Max /\ ~Bug("unbounded") /\ Len(used) > 1
        gone == IF Bug("evicts_newest") THEN used[Len(used) - 1] ELSE used[1]
    IN
    /\ kept' = IF room THEN [kp EXCEPT ![gone] = None] ELSE kp
    /\ order' = IF room THEN SelectSeq(used, LAMBDA x : x # gone) ELSE used

\* Call r's own render ends with o (app code returns or throws).
Ends(r, o) ==
    LET k == key[r]
        s == Slot(k)
    IN
    /\ run[r] \in {"shared", "alone"}
    /\ what' = [what EXCEPT ![r] = o]
    /\ IF run[r] = "alone"
       THEN /\ st' = [st EXCEPT ![r] = IF o = "throws" THEN "failed" ELSE "done"]
            /\ waits' = [waits EXCEPT ![r] = 0]
            /\ run' = [run EXCEPT ![r] = "ended"]
            /\ got' = [got EXCEPT ![r] = [by |-> r, kind |-> o, age |-> 0]]
            /\ how' = [how EXCEPT ![r] = IF o = "throws" THEN "failed" ELSE "alone"]
            /\ told' = [told EXCEPT ![r] =
                          IF o = "throws" /\ Bug("alone_fail_untold") THEN <<>> ELSE <<"none">>]
            /\ IF dyn[r] /\ Bug("dynamic_kept") /\ o = "html" /\ flight[s] = 0
               THEN Store(s, r, o)
               ELSE UNCHANGED <<kept, order>>
            /\ UNCHANGED flight
       ELSE LET current == flight[s] = r
                stored == current /\ Keeps(k, o)
                unkeyed == o = "personal" /\ k = ""
                w == Waiters(r)
                own(c) == unkeyed /\ c # r /\ ~Bug("joiner_takes_variant")
                answered(c) == c \in w /\ ~own(c) /\ (c = r \/ ~Bug("joiners_forgotten"))
                spared(c) == o = "throws" /\ c # r /\ Bug("joiner_spared")
                fails(c) == o = "throws" /\ ~spared(c)
            IN
            /\ IF stored THEN Store(s, r, o) ELSE UNCHANGED <<kept, order>>
            /\ flight' = IF current /\ ~Bug("joiners_forgotten") THEN [flight EXCEPT ![s] = 0] ELSE flight
            /\ st' = [c \in Calls |->
                        IF c \in w /\ own(c) THEN "alone"
                        ELSE IF answered(c) THEN (IF fails(c) THEN "failed" ELSE "done")
                        ELSE st[c]]
            /\ waits' = [c \in Calls |->
                           IF c \in w /\ own(c) THEN c
                           ELSE IF answered(c) THEN 0
                           ELSE waits[c]]
            /\ run' = [c \in Calls |->
                         IF c = r THEN "ended"
                         ELSE IF c \in w /\ own(c) THEN "alone"
                         ELSE run[c]]
            /\ got' = [c \in Calls |->
                         IF answered(c)
                         THEN [by |-> r, kind |-> IF spared(c) THEN "null" ELSE o, age |-> 0]
                         ELSE got[c]]
            /\ how' = [c \in Calls |->
                         IF ~answered(c) THEN how[c]
                         ELSE IF fails(c) THEN "failed"
                         ELSE IF c = r THEN (IF stored THEN "stored" ELSE "unstored")
                         ELSE IF o = "null" \/ spared(c) THEN "unstored"
                         ELSE "joined"]
            /\ told' = [c \in Calls |->
                          IF ~answered(c) THEN told[c]
                          ELSE IF fails(c) THEN <<"none">>
                          ELSE IF c = r
                          THEN <<IF stored \/ (o = "over" /\ Bug("over_told_miss")) THEN "miss"
                                 ELSE "none">>
                          ELSE IF o = "null" \/ spared(c) THEN <<"none">>
                          ELSE <<"hit">>]
    /\ UNCHANGED <<asked, key, dyn>>

\* A whole `ttl` passes: every kept entry is that much older, and the ones kept for `ttl` go (with
\* keeps_forever, they stay).
Ticks ==
    LET goes(k) == kept[k].age + 1 >= Ttl /\ ~Bug("keeps_forever") IN
    /\ \E k \in Keys : kept[k] # None
    /\ kept' = [k \in Keys |->
                  IF kept[k] = None \/ goes(k) THEN None
                  ELSE [kept[k] EXCEPT !.age = IF @ + 1 > Ttl THEN Ttl ELSE @ + 1]]
    /\ order' = SelectSeq(order, LAMBDA k : ~goes(k))
    /\ UNCHANGED <<asked, st, key, dyn, waits, run, what, flight, got, how, told>>

App ==
    \/ \E k \in Keys : Asks(k, FALSE)
    \/ Asks("", TRUE)
    \/ \E c \in Calls : Leaves(c)
    \/ Ticks

\* What is owed: each call waiting ends, as the render it waits on ends.
Owers == Calls
Busy(c) == P!Waiting(st[c])
OwedBy(c) == \E r \in Calls, o \in Outcomes : waits[c] = r /\ Ends(r, o)

Answered(c) == st[c] = "done"

OwnKey == \A c \in Calls : P!OwnKey(Answered(c), key[got[c].by], key[c])
RendersOwn == \A c \in Calls : P!RendersOwn(dyn[c], Answered(c), got[c].by, c)
NeverShared ==
    /\ \A c \in Calls : P!NeverShared(Answered(c) /\ got[c].by # c, dyn[got[c].by])
    /\ \A k \in Keys : P!NeverShared(kept[k] # None, dyn[kept[k].by])
OneInFlight ==
    \A k \in Keys :
        P!OneInFlight(Cardinality({waits[c] : c \in {d \in Calls : st[d] = "waiting" /\ key[d] = k}}))
Joins ==
    [][\A c \in Calls :
         (st[c] = "idle" /\ st'[c] # "idle" /\ kept[key'[c]] = None) =>
            P!Joins(flight[key'[c]] # 0, ~dyn'[c], waits'[c], flight[key'[c]])]_vars
NeverKept == \A k \in Keys : P!NeverKept(kept[k] # None, what[kept[k].by])
SharedAlike ==
    \A c \in Calls : P!SharedAlike(st[c] \in {"done", "failed"}, got[c].kind, what[got[c].by])
StopsWhenAllLeft ==
    \A r \in Calls :
        run[r] \in {"shared", "aborted"} => P!StopsWhenAllLeft(run[r] = "aborted", Waiters(r) # {})
KeptOnlyNamed ==
    \A k \in Keys : P!KeptOnlyNamed(kept[k] # None /\ what[kept[k].by] = "personal", key[kept[k].by] # "")
OwnVariant ==
    \A c \in Calls :
        P!OwnVariant(Answered(c) /\ got[c].kind = "personal", key[c] = "", got[c].by, c)
Bounded == P!Bounded(Weight(kept), Max)
LeastRecentFirst ==
    [][\A k, j \in Keys :
         (kept[k] # None /\ kept'[k] = None /\ kept[j] # None /\ kept'[j] # None) =>
            P!LeastRecentFirst(Pos(order, k), Pos(order, j))]_vars
HitsWhenKept ==
    [][\A c \in Calls :
         (st[c] = "idle" /\ st'[c] # "idle" /\ ~dyn'[c]) =>
            P!HitsWhenKept(kept[key'[c]] # None,
                           st'[c] = "done" /\ got'[c].by = kept[key'[c]].by)]_vars
WithinTtl == \A c \in Calls : P!WithinTtl(Answered(c) /\ how[c] = "memo", got[c].age, Ttl)
Told == \A c \in Calls : P!Told(st[c] \in {"done", "failed"}, told[c], how[c])
Settles == \A c \in Calls : P!Waiting(st[c]) ~> P!Ended(st[c])
====

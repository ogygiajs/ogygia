---- MODULE PageFresh ----
\* A stored page's freshness at origin and at one edge (packages/core: the vary store's `valid`;
\* packages/postrender/src: the `FRESH` decisions, the refresh lease, and the grants that carry what
\* remains of a page's life). One page, one variant, two origin processes sharing a backend that
\* holds the refresh lease (`meta`, `ifAbsent`).
\*
\* Time is whole steps. A render reads its data at `read` and makes a page fresh until `read + ttl`,
\* servable stale while refreshed until `+ swr` (the app's: on or off), and stale if renders fail
\* until `+ sie`, each capped by the `changesAt` of what it read. A visitor's request comes to the
\* edge: a fresh copy is served; a copy in its swr window is served stale, and an edge whose
\* refreshes are marked (the Cloudflare function) asks origin for it itself on each such hit, a
\* request origin answers as any other, storing the answer only when it started less than
\* `maxFillMs` ago. Otherwise origin answers by `FRESH`: fresh, stale with one
\* refresh (a process's flight and the region's lease), or a render: a failed one answers the stale
\* page within `sie`, else the error (which the edge covers from its own copy within its `sie`), and
\* a 404 evicts the page. Every answer with a page grants the edge its life: absolute bounds and
\* `read` to an edge that ages from `read`, what remains to one that ages from its own put, with no
\* swr when its refreshes are not marked. The page's content changes once: origin evicts, purges
\* the edge at once and again `maxFillMs` later, and a refresh that started before is fenced out.
\*
\* Not modelled: the refresh queue (a full one serves stale and runs none), a backend without the
\* lease (one refresh per process: `OneRefresh` per process is refresh_per_hit's), the lease's own
\* expiry (a cost bound, never a wrong page), a refresh whose inputs cannot be rebuilt, the
\* backend's lag (EdgeWalk's second purge), a visitor's render slower than its ttl (a refresh's
\* is: it is not stored), validators and 304s, the leaf's `failed` mark, the edge's
\* `stale-if-error` cap by its max TTL, clock skew between tiers, and more than one variant (each is
\* kept alone).
EXTENDS Integers, Prelude, Planted

Ttl == 1
Sie == 1
\* The `changesAt` of what the page reads.
Change == 3
MaxT == 3
MaxFill == 1
Processes == {"p1", "p2"}
Modes == {"ok", "fail", "gone"}

Min(a, b) == IF a < b THEN a ELSE b
Max(a, b) == IF a > b THEN a ELSE b

NoLeaf == [on |-> FALSE, r |-> 0, ver |-> 0, fu |-> 0, su |-> 0, eu |-> 0]
NoFill == [on |-> FALSE, t0 |-> 0, copy |-> NoLeaf, del |-> FALSE]
NoRefresh == [n |-> 0, r |-> 0, ver |-> 0]
NoAns == [how |-> "none", ver |-> 0, failed |-> FALSE, oerr |-> FALSE, within |-> FALSE]

\* now: the time. swr: the app's stale-while-revalidate (0 or 1). aging: the edge ages copies from
\* `read` (marked refreshes) or from its own put. ver: the content's version. mode: what a render
\* does now. leaf: origin's page; copy: the edge's (read, version, and its fresh, swr and sie ends).
\* refresh: each process's refreshes running, the read and version of the first; lease: who holds
\* the region's lease. fill: the edge's own refreshes in flight (when the latest started, and what
\* it brings).
\* purge2: when the second purge is due (0: none owed). gone: a render answered 404. ans: the last
\* answer this instant (how it was served, the version served, whether a render failed, whether
\* origin answered the error, and whether its page was then within `sie`).
VARIABLES now, swr, aging, ver, mode, leaf, copy, refresh, lease, fill, purge2, gone, ans

vars == <<now, swr, aging, ver, mode, leaf, copy, refresh, lease, fill, purge2, gone, ans>>

P == INSTANCE PageFreshPromise

Init ==
    /\ now = 0
    /\ swr \in {0, 1}
    /\ aging \in {"read", "put"}
    /\ ver = 0
    /\ mode = "ok"
    /\ leaf = NoLeaf
    /\ copy = NoLeaf
    /\ refresh = [p \in Processes |-> NoRefresh]
    /\ lease = "free"
    /\ fill = NoFill
    /\ purge2 = 0
    /\ gone = FALSE
    /\ ans = NoAns

\* A page rendered now: its bounds from `read`, each capped by the change.
NewLeaf(r, v) ==
    [on |-> TRUE, r |-> r, ver |-> v, fu |-> Min(r + Ttl, Change),
     su |-> IF Bug("uncapped_swr") THEN r + Ttl + swr ELSE Min(r + Ttl + swr, Change),
     eu |-> Min(r + Ttl + swr + Sie, Change)]

\* Where a page is in its life now.
Age(l) ==
    IF ~l.on THEN "none"
    ELSE IF now < l.fu THEN "fresh"
    ELSE IF now < l.su THEN "swr"
    ELSE IF now < (IF Bug("stale_past_change") THEN l.r + Ttl + swr + Sie ELSE l.eu) THEN "sie"
    ELSE "dead"

\* The edge's copy of page l, granted now: the same ends whichever way the edge ages it.
Grant(l) ==
    LET a == now - l.r
        fu == CASE aging = "put" /\ Bug("grant_full_ttl_on_hit") /\ a > 0 -> Min(now + Ttl, Change)
                [] aging = "read" /\ Bug("double_age") -> Min(l.r + Max(0, Ttl - a), Change)
                [] OTHER -> l.fu
        su == IF aging = "read" \/ Bug("swr_unmarked_granted") THEN Max(l.su, fu) ELSE fu IN
    [on |-> TRUE, r |-> l.r, ver |-> l.ver, fu |-> fu, su |-> su, eu |-> l.eu]

Served(how, l) == [NoAns EXCEPT !.how = how, !.ver = l.ver]

\* Process p starts a refresh of a page in its swr window: when it runs none (its flight) and the
\* region's lease is free.
StartsRefresh(p) ==
    IF /\ refresh[p].n = 0 \/ (Bug("refresh_per_hit") /\ refresh[p].n = 1)
       /\ lease \in {"free", p} \/ Bug("refresh_per_process")
    THEN /\ refresh' = [refresh EXCEPT ![p] =
                IF @.n = 0 THEN [n |-> 1, r |-> now, ver |-> ver] ELSE [@ EXCEPT !.n = @ + 1]]
         /\ lease' = p
    ELSE UNCHANGED <<refresh, lease>>

\* Origin's process p answers a request the edge forwarded.
Origin(p) ==
    LET age == Age(leaf) IN
    CASE age = "fresh" ->
            /\ ans' = Served("fresh", leaf)
            /\ copy' = Grant(leaf)
            /\ UNCHANGED <<leaf, refresh, lease, gone>>
      [] age = "swr" ->
            /\ ans' = Served("stale", leaf)
            /\ copy' = Grant(leaf)
            /\ StartsRefresh(p)
            /\ UNCHANGED <<leaf, gone>>
      [] mode = "ok" ->
            IF age = "sie" /\ Bug("sie_without_failure")
            THEN /\ ans' = Served("sie", leaf)
                 /\ UNCHANGED <<leaf, copy, refresh, lease, gone>>
            ELSE /\ leaf' = NewLeaf(now, ver)
                 /\ copy' = Grant(NewLeaf(now, ver))
                 /\ ans' = [NoAns EXCEPT !.how = "render", !.ver = ver]
                 /\ gone' = FALSE
                 /\ UNCHANGED <<refresh, lease>>
      [] mode = "fail" ->
            IF age = "sie" /\ (swr > 0 \/ ~Bug("sie_needs_refresh"))
            THEN /\ ans' = [Served("sie", leaf) EXCEPT !.failed = TRUE]
                 /\ copy' = Grant(leaf)
                 /\ UNCHANGED <<leaf, refresh, lease, gone>>
            ELSE /\ ans' = IF copy.on /\ now < copy.eu
                           THEN [Served("sie", copy) EXCEPT !.failed = TRUE, !.oerr = TRUE,
                                 !.within = (age = "sie")]
                           ELSE [NoAns EXCEPT !.how = "error", !.oerr = TRUE, !.within = (age = "sie")]
                 /\ UNCHANGED <<leaf, copy, refresh, lease, gone>>
      [] OTHER ->
            /\ ans' = [NoAns EXCEPT !.how = "gone"]
            /\ gone' = TRUE
            /\ IF Bug("sie_after_404") THEN UNCHANGED <<leaf, copy>>
               ELSE leaf' = NoLeaf /\ copy' = NoLeaf
            /\ UNCHANGED <<refresh, lease>>

\* A request origin must render while its process's refresh of the page runs joins that refresh
\* (the vary store's flight, one per key in a process; StoredPage's): it waits for the refresh's end
\* and is taken after it. An evict drops the flight, so a request after one renders for itself.
Joins(p) == Age(leaf) \notin {"fresh", "swr"} /\ refresh[p].n > 0 /\ refresh[p].ver = ver

\* The edge's own refresh: origin's process p answers it now as any request, and the answer lands
\* at FillLands. A page fresh or in its swr window is granted (the latter starts origin's refresh);
\* else origin renders: a page is stored and granted, a failure answers the page within `sie`, else
\* an error the edge stores nothing of, and a 404 evicts the page and purges the edge (and its
\* answer, landing, deletes the edge's copy). Each stale hit asks again: the latest answer that
\* stores or deletes is what lands last.
Fill(p) ==
    LET age == Age(leaf)
        asked(c, del) ==
            \* (one that stores nothing leaves an earlier one of this tick to land)
            fill' = IF c.on \/ del \/ ~fill.on \/ fill.t0 < now
                    THEN [on |-> TRUE, t0 |-> now, copy |-> c, del |-> del]
                    ELSE fill IN
    CASE age \in {"fresh", "swr"} ->
            /\ asked(Grant(leaf), FALSE)
            /\ IF age = "swr" THEN StartsRefresh(p) ELSE UNCHANGED <<refresh, lease>>
            /\ UNCHANGED <<leaf, copy, gone>>
      [] mode = "ok" ->
            /\ leaf' = NewLeaf(now, ver) /\ gone' = FALSE
            /\ asked(Grant(NewLeaf(now, ver)), FALSE)
            /\ UNCHANGED <<copy, refresh, lease>>
      [] mode = "fail" ->
            /\ asked(IF age = "sie" THEN Grant(leaf) ELSE NoLeaf, FALSE)
            /\ UNCHANGED <<leaf, copy, refresh, lease, gone>>
      [] OTHER ->
            /\ leaf' = NoLeaf /\ gone' = TRUE /\ copy' = NoLeaf
            /\ asked(NoLeaf, TRUE)
            /\ UNCHANGED <<refresh, lease>>

\* A visitor's request, at the edge; origin's process p answers what the edge does not.
Req(p) ==
    /\ IF copy.on /\ now < copy.fu
       THEN /\ ans' = Served("fresh", copy)
            /\ UNCHANGED <<leaf, copy, refresh, lease, fill, gone>>
       ELSE IF copy.on /\ now < copy.su
       THEN /\ ans' = Served("stale", copy)
            \* an edge that ages from `read` asks origin for the page now, marked as its own refresh
            /\ IF aging = "read"
               THEN ~Joins(p) /\ Fill(p)
               ELSE UNCHANGED <<leaf, copy, refresh, lease, fill, gone>>
       ELSE /\ ~Joins(p)
            /\ Origin(p) /\ UNCHANGED fill
    /\ UNCHANGED <<now, swr, aging, ver, mode, purge2>>

\* Time passes (not past a purge owed).
Tick ==
    /\ now < MaxT /\ purge2 = 0
    /\ now' = now + 1
    /\ ans' = NoAns
    /\ UNCHANGED <<swr, aging, ver, mode, leaf, copy, refresh, lease, fill, purge2, gone>>

\* Renders start to succeed, fail, or answer 404.
Renders(m) ==
    /\ mode # m
    /\ mode' = m
    /\ UNCHANGED <<now, swr, aging, ver, leaf, copy, refresh, lease, fill, purge2, gone, ans>>

\* The content changes: origin evicts the page, and purges the edge now and again `maxFillMs` later.
Evict ==
    /\ ver = 0
    /\ ver' = 1
    /\ leaf' = IF Bug("stale_after_evict") /\ leaf.on THEN [leaf EXCEPT !.fu = Min(@, now)] ELSE NoLeaf
    /\ copy' = NoLeaf
    /\ purge2' = now + MaxFill
    /\ ans' = NoAns
    /\ UNCHANGED <<now, swr, aging, mode, refresh, lease, fill, gone>>

App ==
    \/ \E p \in Processes : Req(p)
    \/ Tick
    \/ \E m \in Modes : Renders(m)
    \/ Evict

\* Process p's refresh ends: a page rendered is written, unless an evict came since it started or
\* it ended past its own freshness (it was out of date before it could be stored). A
\* 404 is an answer, a refresh's too: origin evicts the page and purges the edge, as for any 404 (an
\* evict needs no fence).
RefreshEnds(p) ==
    /\ refresh[p].n > 0 /\ ~Bug("refresh_hangs")
    /\ refresh' = [refresh EXCEPT ![p] = IF @.n = 1 THEN NoRefresh ELSE [@ EXCEPT !.n = @ - 1]]
    /\ lease' = IF refresh[p].n = 1 /\ lease = p THEN "free" ELSE lease
    /\ CASE /\ mode = "ok" /\ (refresh[p].ver = ver \/ Bug("refresh_unfenced"))
            /\ now < NewLeaf(refresh[p].r, refresh[p].ver).fu ->
            leaf' = NewLeaf(refresh[p].r, refresh[p].ver) /\ gone' = FALSE
      [] mode = "gone" -> leaf' = NoLeaf /\ gone' = TRUE
      [] OTHER -> UNCHANGED <<leaf, gone>>
    /\ copy' = IF mode = "gone" THEN NoLeaf ELSE copy
    /\ UNCHANGED <<now, swr, aging, ver, mode, fill, purge2, ans>>

\* The edge's own refreshes land: the latest is stored only when it started less than `maxFillMs` ago.
FillLands ==
    /\ fill.on
    /\ copy' = IF (fill.copy.on \/ fill.del)
                  /\ now - (IF Bug("refresh_t0_after_fetch") THEN now ELSE fill.t0) < MaxFill
               THEN fill.copy ELSE copy
    /\ fill' = NoFill
    /\ UNCHANGED <<now, swr, aging, ver, mode, leaf, refresh, lease, purge2, gone, ans>>

\* The second purge, `maxFillMs` after the evict.
Purges ==
    /\ purge2 # 0
    /\ now' = Max(now, purge2)
    /\ copy' = NoLeaf
    /\ purge2' = 0
    /\ ans' = NoAns
    /\ UNCHANGED <<swr, aging, ver, mode, leaf, refresh, lease, fill, gone>>

\* What is owed: each process's refreshes end, the edge's fill lands, the second purge goes.
Owers == Processes \cup {"edge", "purge"}
Busy(o) ==
    \/ o \in Processes /\ refresh[o].n > 0
    \/ o = "edge" /\ fill.on
    \/ o = "purge" /\ purge2 # 0
OwedBy(o) ==
    \/ o \in Processes /\ RefreshEnds(o)
    \/ o = "edge" /\ FillLands
    \/ o = "purge" /\ Purges

\* A page served from a copy, fresh or stale.
FromCopy == ans.how \in {"fresh", "stale", "sie"}

TtlBoundAcrossTiers ==
    /\ leaf.on => P!TtlBoundAcrossTiers(leaf.fu, leaf.r + Ttl)
    /\ copy.on => P!TtlBoundAcrossTiers(copy.fu, copy.r + Ttl)
EdgeServesFreshUntilTtl == copy.on => P!EdgeServesFreshUntilTtl(copy.fu, Min(copy.r + Ttl, Change))
NotBefore == P!NotBefore(FromCopy, purge2 = 0, ans.ver = ver)
OneRefresh ==
    \A p, q \in Processes :
        P!OneRefresh(IF p = q THEN refresh[p].n ELSE refresh[p].n + refresh[q].n)
NoRefreshAfterClear == P!NoRefreshAfterClear(leaf.on, leaf.ver = ver)
CappedByChange == P!CappedByChange(FromCopy, now < Change)
SieOnlyAfterFailure == P!SieOnlyAfterFailure(ans.how = "sie", ans.failed)
SieWithoutSwr == P!SieWithoutSwr(ans.oerr, ans.within)
GoneNeverStale == P!GoneNeverStale(gone, leaf.on)
SwrOnlyMarked == copy.on => P!SwrOnlyMarked(aging = "put", copy.su, copy.fu)
====

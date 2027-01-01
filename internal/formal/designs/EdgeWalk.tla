---- MODULE EdgeWalk ----
\* The edge walk and origin's answers to it (packages/postrender/src/edge/walk.ts: the walk, the
\* strip and the mint; origin-edge.ts: the key proof, node answers, `og-chain` and route nodes;
\* core's verdict rows for a keyed answer), over one page that reads one keyed vary.
\*
\* A request comes to the edge half or straight to origin, from a visitor whose cookie the vary
\* reads, with or without `og-*` headers of its own choosing and an `og-vid`. The edge half deletes
\* the request's `og-*` headers, reads the page's node (a node it holds may be the program's before
\* a deploy, one an adversary wrote, a CloudFront route node that leaves out a vary this page also
\* reads, or none, when it reads it from origin), computes the key, mints an `og-vid` when the
\* visitor has none, and serves its copy under the key or forwards the request with `og-key` over
\* the connection whose edge proof (mTLS) holds. Origin recomputes the vary's value with its own
\* program and grants the answer public only when the key names that value and its source hash and
\* covers every vary the page read, on a proved connection; a cache between edge and origin keys
\* by URL and honours `Vary`. The answer teaches the edge origin's node (`og-chain`), and the edge
\* stores a public answer under its key once it lands. The page's content changes once: origin
\* evicts its store, purges every edge once at once and again at `settledMs` (`maxFillMs` + the
\* backend's `lagMs`): a refill that started before the evict, or read a replica still lagging, has
\* landed by then. A visitor may ask again and again (the app's choice to start; each next request
\* is owed): with no page changing, the edge serves it within two trips to origin.
\*
\* Values: the program before the deploy (hash 1) puts both visitors under A; the one after (hash 2)
\* splits them, a under A and b under B, so a key made with the old node and a key made with the new
\* one can name the same value for different visitors.
\*
\* Not modelled: the walk's depth past one vary (each node is read the same way, root first), the
\* edge's own cache keyed by anything but the key (the CDN obeys the key, `Vary` and tag purges: the
\* emulator's contract), the targeted lifetime header (an edge that has one keeps the cache in front
\* of origin out by `private`, so the cache here is CloudFront's case, the one `Vary: og-key` alone
\* guards), more than one fill in flight at a time (one is enough to race the purges), the deploy's
\* own purge of the build before (DeployThaw's), the exception the repair publishes (the answer's
\* `og-chain` teaches the per-resource node here), a second evict, the purges' own tries, the length
\* of `og-key` (`boundKey`), the log record, and the browser's own cache.
EXTENDS Prelude, Planted

Visitors == {"a", "b"}
Vals == {"A", "B"}
Hashes == {1, 2}
\* The node the edge holds: none, the program before or after the deploy, an adversary's, or a route
\* node that leaves out the page's second vary.
Nodes == {"none", "x1", "x2", "forged", "route"}
Vias == {"edge", "direct"}
Kinds == {"plain", "chose", "new"}
Keys == [val : Vals, x : Hashes]

Val(x, c) == IF x = 2 /\ c = "b" THEN "B" ELSE "A"
Other(v) == IF v = "A" THEN "B" ELSE "A"
NodeOf(x) == IF x = 1 THEN "x1" ELSE "x2"

None == [kv |-> "-", kx |-> 0, v |-> "-", x |-> 0, ver |-> 0, kind |-> "none"]
NoFill == [on |-> FALSE, store |-> FALSE, kv |-> "-", kx |-> 0, v |-> "-", x |-> 0, ver |-> 0,
           at |-> "none", teach |-> 0, mint |-> FALSE]
NoKey == [val |-> "-", x |-> 0, full |-> FALSE]

\* h: origin's program. node: the node the edge holds. edge: its copies by key (the key's value and
\* hash, the page's value, the program that rendered it, the content's version, and whether it is
\* a page or a node answer). fill: the request forwarded and not landed. ev: the content change
\* (none; origin's evict owed; evicted, the replica lag not over; lag over, refills may still land;
\* done). purged: how many of the change's purges landed. seek: a visitor asking again and again
\* (idle; asking; late, past two trips; served from the edge within them, hit, or past them, slow),
\* seeker its cookie, trips its trips to origin. bad: what a public answer's key failed to prove. honoured: origin acted on an
\* `og-` header a client chose. urlkeyed: the cache in front of origin kept a keyed page by URL.
\* cookied: the edge stored a `Set-Cookie`. persisted: origin persisted state for a minted id.
VARIABLES h, node, edge, fill, ev, purged, seek, seeker, trips, bad, honoured, urlkeyed, cookied,
    persisted

vars == <<h, node, edge, fill, ev, purged, seek, seeker, trips, bad, honoured, urlkeyed, cookied,
          persisted>>

P == INSTANCE EdgeWalkPromise

Init ==
    /\ h = 1
    /\ node = "none"
    /\ edge = [k \in Keys |-> None]
    /\ fill = NoFill
    /\ ev = "none"
    /\ purged = 0
    /\ seek = "idle"
    /\ seeker = "a"
    /\ trips = 0
    /\ bad = {}
    /\ honoured = FALSE
    /\ urlkeyed = FALSE
    /\ cookied = FALSE
    /\ persisted = FALSE

\* A visitor asks again and again: within two trips, or past them.
Asking == seek \in {"asking", "late"}

\* The edge half runs (it strips, walks and mints) on a request through the edge.
Half(via) == via = "edge" /\ ~Bug("edge_half_bypassed")

\* The node the walk reads: the one it holds, or origin's, read now.
Learned == IF node = "none" THEN NodeOf(h) ELSE node

\* The key the edge computes for visitor c with the node it read.
EdgeKey(c) ==
    CASE Learned = "x1" -> [val |-> Val(1, c), x |-> 1, full |-> TRUE]
      [] Learned = "x2" -> [val |-> Val(2, c), x |-> 2, full |-> TRUE]
      [] Learned = "forged" -> [val |-> Other(Val(h, c)), x |-> h, full |-> TRUE]
      [] OTHER -> [val |-> Val(h, c), x |-> h, full |-> FALSE]

Slot(k) == [val |-> k.val, x |-> k.x]

\* The key origin is forwarded: the edge's; none from a request that came around the edge half
\* (origin ignores `og-key` there).
Fwd(c, via) == IF Half(via) THEN EdgeKey(c) ELSE NoKey

\* The edge holds a copy under the key.
Hit(c, via) == Half(via) /\ EdgeKey(c).full /\ edge[Slot(EdgeKey(c))].kind # "none"

\* The edge reads the node from origin, and keeps the answer: as a node, or, with
\* node_served_as_page, under the page's key.
NodeRead(via) == Half(via) /\ node = "none"
AfterNodeRead(c, via) ==
    IF NodeRead(via) /\ Bug("node_served_as_page") /\ EdgeKey(c).full
    THEN [edge EXCEPT ![Slot(EdgeKey(c))] =
            [kv |-> EdgeKey(c).val, kx |-> EdgeKey(c).x, v |-> "-", x |-> 0, ver |-> 0,
             kind |-> "node"]]
    ELSE edge

\* Origin's verdict: public only when the key it was forwarded names its own value and hash and
\* covers every vary the page read, on a proved connection.
Grant(c, via) ==
    LET k == Fwd(c, via)
        has == k.val # "-"
        proved == via = "edge"
        eqv == k.val = Val(h, c)
        eqx == k.x = h IN
    \/ has /\ proved /\ k.full /\ eqv /\ eqx
    \/ Bug("asserted_keys") /\ has /\ proved
    \/ Bug("poisoned_by_mismatch") /\ has /\ proved /\ k.full /\ eqx
    \/ Bug("proof_ignores_source") /\ has /\ proved /\ k.full /\ eqv
    \/ Bug("route_hint_grants") /\ has /\ proved /\ eqv /\ eqx
    \/ Bug("grant_without_key_proof") /\ ~has

\* What the key of a public answer failed to prove.
Missing(c, via) ==
    LET k == Fwd(c, via) IN
    (IF k.val = Val(h, c) THEN {} ELSE {"value"})
    \cup (IF k.x = h THEN {} ELSE {"hash"})
    \cup (IF k.val # "-" /\ k.full THEN {} ELSE {"cover"})
    \cup (IF via = "edge" THEN {} ELSE {"proof"})

\* The page origin renders: for its own value (with asserted_keys, the key's).
Page(c, via) ==
    IF Bug("asserted_keys") /\ Fwd(c, via).val # "-" THEN Fwd(c, via).val ELSE Val(h, c)

\* The content version a render reads: the old one from origin's store before its evict, or from a
\* replica still lagging after it (the worst case: a read in either window reads the old one).
Ver == IF ev \in {"none", "owed", "lag"} THEN 0 ELSE 1

\* Where the change was when a fill started.
At == CASE ev \in {"none", "owed"} -> "pre" [] ev = "lag" -> "lag" [] OTHER -> "post"

\* Origin acts on an `og-` header a client chose.
Honours(via, chose) ==
    /\ chose
    /\ \/ via = "edge" /\ (Bug("client_og_key_kept") \/ Bug("edge_half_bypassed"))
       \/ via = "direct" /\ Bug("unproven_rid_trusted")

\* What origin's answer leaves beside the copy: what its key failed to prove, the cache in front
\* of origin, and what it persisted.
Answered(c, via, chose, vid) ==
    /\ bad' = IF Grant(c, via) THEN bad \cup Missing(c, via) ELSE bad
    /\ urlkeyed' = (urlkeyed \/ (Grant(c, via) /\ Fwd(c, via).val # "-" /\ Bug("proof_header_unvaried")))
    /\ honoured' = (honoured \/ Honours(via, chose))
    /\ persisted' = (persisted \/ (Half(via) /\ ~vid /\ Bug("mint_persisted")))

\* A request (the app's), from visitor c, with an `og-vid` and none of its own `og-*` headers
\* (plain), with `og-*` headers it chose, or with no `og-vid` (new): served from the edge, or
\* forwarded, its answer in flight.
Ask(c, via, kind) ==
    LET chose == kind = "chose"
        vid == kind # "new" IN
    /\ ~fill.on /\ ~Asking
    /\ IF Hit(c, via)
       THEN /\ node' = Learned
            /\ edge' = AfterNodeRead(c, via)
            /\ UNCHANGED <<fill, bad, honoured, urlkeyed, persisted>>
       ELSE LET k == Fwd(c, via)
                store == Grant(c, via) /\ k.full IN
            /\ node' = IF NodeRead(via) THEN NodeOf(h) ELSE node
            /\ edge' = AfterNodeRead(c, via)
            /\ fill' = IF store
                       THEN [on |-> TRUE, store |-> TRUE, kv |-> k.val, kx |-> k.x, v |-> Page(c, via),
                             x |-> h, ver |-> Ver, at |-> At,
                             teach |-> IF Half(via) THEN h ELSE 0, mint |-> Half(via) /\ ~vid]
                       ELSE [NoFill EXCEPT !.on = TRUE, !.teach = IF Half(via) THEN h ELSE 0]
            /\ Answered(c, via, chose, vid)
    /\ UNCHANGED <<h, ev, purged, seek, seeker, trips, cookied>>

\* A deploy changes origin's program; edges keep the node they hold.
Deploy ==
    /\ h = 1 /\ ~Asking
    /\ h' = 2
    /\ UNCHANGED <<node, edge, fill, ev, purged, seek, seeker, trips, bad, honoured, urlkeyed, cookied, persisted>>

\* The node the edge reads changes: evicted (none), an adversary's, or the route's.
NodeIs(n) ==
    /\ node # n /\ ~Asking
    /\ node' = n
    /\ UNCHANGED <<h, edge, fill, ev, purged, seek, seeker, trips, bad, honoured, urlkeyed, cookied, persisted>>

\* Every edge's copies of the page, purged by its resource tag.
Purge == IF Bug("purge_by_url_only") THEN edge ELSE [k \in Keys |-> None]

\* The page's content changes: origin's evict is owed.
Change ==
    /\ ev = "none" /\ ~Asking
    /\ ev' = "owed"
    /\ IF Bug("purge_before_evict")
       THEN edge' = Purge /\ purged' = 1
       ELSE UNCHANGED <<edge, purged>>
    /\ UNCHANGED <<h, node, fill, seek, seeker, trips, bad, honoured, urlkeyed, cookied, persisted>>

\* A visitor starts asking again and again.
Seek(c) ==
    /\ ~Asking /\ ~fill.on /\ ev \in {"none", "done"}
    /\ seek' = "asking"
    /\ seeker' = c
    /\ trips' = 0
    /\ UNCHANGED <<h, node, edge, fill, ev, purged, bad, honoured, urlkeyed, cookied, persisted>>

App ==
    \/ \E c \in Visitors, via \in Vias, kind \in Kinds : Ask(c, via, kind)
    \/ Deploy
    \/ \E n \in {"none", "forged", "route"} : NodeIs(n)
    \/ Change
    \/ \E c \in Visitors : Seek(c)

\* The forwarded answer lands: a public one is stored under its key (with set_cookie_cached, with
\* the edge's `Set-Cookie`), and its `og-chain` teaches the edge origin's node.
Lands ==
    /\ fill.on /\ ~Bug("fill_hangs")
    /\ edge' = IF fill.store
               THEN [edge EXCEPT ![[val |-> fill.kv, x |-> fill.kx]] =
                        [kv |-> fill.kv, kx |-> fill.kx, v |-> fill.v, x |-> fill.x, ver |-> fill.ver,
                         kind |-> "leaf"]]
               ELSE edge
    /\ node' = IF fill.teach # 0 /\ ~Bug("chain_unlearned") THEN NodeOf(fill.teach) ELSE node
    /\ cookied' = (cookied \/ (fill.store /\ fill.mint /\ Bug("set_cookie_cached")))
    /\ fill' = NoFill
    /\ UNCHANGED <<h, ev, purged, seek, seeker, trips, bad, honoured, urlkeyed, persisted>>

\* Origin evicts its store, then purges every edge.
OriginEvict ==
    /\ ev = "owed"
    /\ ev' = "lag"
    /\ IF purged = 0 THEN edge' = Purge /\ purged' = 1 ELSE UNCHANGED <<edge, purged>>
    /\ UNCHANGED <<h, node, fill, seek, seeker, trips, bad, honoured, urlkeyed, cookied, persisted>>

\* The backend's replicas catch up (`lagMs`). With refill_after_lagged_read, the second purge comes
\* at `maxFillMs` alone, here.
LagEnds ==
    /\ ev = "lag"
    /\ ev' = "settling"
    /\ IF Bug("refill_after_lagged_read")
       THEN edge' = Purge /\ purged' = 2
       ELSE UNCHANGED <<edge, purged>>
    /\ UNCHANGED <<h, node, fill, seek, seeker, trips, bad, honoured, urlkeyed, cookied, persisted>>

\* `settledMs` after the evict: every fill that started before it, or read a lagging replica, has
\* landed (or was given up), and the second purge lands.
Settled ==
    /\ ev = "settling"
    /\ ~(fill.store /\ fill.at \in {"pre", "lag"})
    /\ ev' = "done"
    /\ IF Bug("refill_after_purge") \/ Bug("refill_after_lagged_read")
       THEN UNCHANGED <<edge, purged>>
       ELSE edge' = Purge /\ purged' = 2
    /\ UNCHANGED <<h, node, fill, seek, seeker, trips, bad, honoured, urlkeyed, cookied, persisted>>

\* The asking visitor's next request: served from the edge, or a trip to origin whose answer lands.
\* Past two trips, it is late: still asking, and served late if ever.
Retry ==
    /\ Asking
    /\ LET c == seeker IN
       IF Hit(c, "edge")
       THEN /\ seek' = IF seek = "late" THEN "slow" ELSE "hit"
            /\ trips' = 0
            /\ node' = Learned
            /\ edge' = AfterNodeRead(c, "edge")
            /\ UNCHANGED <<bad, honoured, urlkeyed, persisted>>
       ELSE LET k == EdgeKey(c)
                read == AfterNodeRead(c, "edge") IN
            /\ trips' = IF trips = 2 THEN 2 ELSE trips + 1
            /\ seek' = IF trips = 2 THEN "late" ELSE seek
            /\ edge' = IF Grant(c, "edge") /\ k.full
                       THEN [read EXCEPT ![Slot(k)] =
                                [kv |-> k.val, kx |-> k.x, v |-> Page(c, "edge"), x |-> h,
                                 ver |-> Ver, kind |-> "leaf"]]
                       ELSE read
            /\ node' = IF ~Bug("chain_unlearned") \/ node = "none" THEN NodeOf(h) ELSE node
            /\ Answered(c, "edge", FALSE, TRUE)
    /\ UNCHANGED <<h, fill, ev, purged, seeker, cookied>>

\* What is owed: a forwarded answer lands; a content change's evict, lag and purges run out; an
\* asking visitor's next request goes.
Owers == {"fill", "evict", "seek"}
Busy(o) ==
    \/ o = "fill" /\ fill.on
    \/ o = "evict" /\ ev \in {"owed", "lag", "settling"}
    \/ o = "seek" /\ Asking
OwedBy(o) ==
    \/ o = "fill" /\ Lands
    \/ o = "evict" /\ OriginEvict
    \/ o = "evict" /\ LagEnds
    \/ o = "evict" /\ Settled
    \/ o = "seek" /\ Retry

EdgeNeverWrongLeaf ==
    \A k \in Keys :
        P!EdgeNeverWrongLeaf(edge[k].kind = "leaf", edge[k].v = edge[k].kv /\ edge[k].x = edge[k].kx)
KeyIsProof == P!KeyIsProof("value" \notin bad, "proof" \notin bad)
NodeCannotPublish == P!NodeCannotPublish("cover" \notin bad)
NodeNeverPage == P!NodeNeverPage(\E k \in Keys : edge[k].kind = "node")
ClientKeyStripped == P!ClientKeyStripped(honoured)
PublicKeyedVariesOnProof == P!PublicKeyedVariesOnProof(urlkeyed)
StaleShapeCostsOnly == P!StaleShapeCostsOnly("hash" \notin bad)
EdgePurgeReachesVariants ==
    P!EdgePurgeReachesVariants(ev = "done", \A k \in Keys : edge[k].kind = "none" \/ edge[k].ver = 1)
PurgeAfterEvict == P!PurgeAfterEvict(purged > 0, ev \notin {"none", "owed"})
MintNeverCached == P!MintNeverCached(cookied)
EdgeMintNotPersisted == P!EdgeMintNotPersisted(persisted)
EventuallyEdgeHit == P!Seeking(seek) ~> P!EdgeHit(seek)
====

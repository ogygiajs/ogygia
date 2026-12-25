---- MODULE View ----
\* Views and the exposures they become, at origin and from the CDN's logs (packages/core/src/
\* server/view.ts: VIEW, the view at the request scope's end, `views.ingest`; the page store's log
\* receiver, `store.views()`, which hands an invocation's records to the ingest).
\*
\* The edge serves the CDN's target, which writes its request id as `og-rid` and in each record, or
\* writes none (Akamai: the log's own id is the record's). A visitor's request reaches the edge (the
\* app's step): a crawler's or not, its page with one hole the edge includes (where the target sends
\* `og-rid`: Cloudflare runs includes, Akamai none), which renders or falls back (`e=throw`), and the
\* edge's key for its vary logged right, wrong (a forged or stale value), or not at all (dropped to
\* fit). It is a hit, or a miss origin serves, on a connection whose edge
\* proof holds, counting each part that is a view as it serves it. The edge's invocation logs a
\* record of the page, one of the hole, and the line of its own Cache API lookup (a CDN subrequest).
\* A request may reach origin directly instead (the app's step), with an `og-rid` of its own
\* choosing, on a connection with no edge proof. The CDN may drop a page or hole record while
\* another of the invocation's stays (its step); then it delivers an invocation's records together
\* (its step): the receiver drops the
\* subrequest's line and a hole that fell back, counts what was lost from the page record's `n`
\* (or an orphan hole record), and hands the rest to the ingest, which skips what origin counted,
\* a crawler and a vary whose logged value origin does not recompute, walks a record with no key,
\* and exposes the rest with the log's id and the recomputed value.
\*
\* Not modelled: the VIEW table's other inputs (kind, purpose, method, status, how the body ended:
\* a crawler stands for a request that is no view), `stale` (ingested as a hit), a record cut to fit
\* (`t=1`, said and skipped), the ingest's window of ids (a record delivered twice gives the same
\* exposure), a deploy that changed the tree (`view_key_mismatch`, `view_unwalkable`), holes
\* past one, the exposure's own batching (Outbox's), and an invocation whose every record the CDN
\* lost: nothing delivered names it, so the receiver cannot count it (the gap check estimates it
\* from misses, a stated limit of the postrender docs).
EXTENDS Prelude, Planted

CONSTANTS MaxReqs

Caches == {"hit", "origin"}
Keys == {"right", "wrong", "none"}
Holes == {"ok", "throw"}
\* The hole a request has: one where the target sends `og-rid` (Cloudflare's includes), none else.
HolesOf(rs) == IF rs = "sent" THEN Holes ELSE {"none"}
AnyHole == Holes \cup {"none"}
\* The parts of a request that may be views.
Parts == {"page", "hole"}

\* rids: whether the target sends `og-rid`. reqs: the requests, each how it came. log: the records
\* written and not yet delivered or dropped. made: every record written. got: the records delivered.
\* exp: the exposures, each its id, its request and part, whether it carries the value origin
\* recomputed, and where it came from. losses: the deliveries that lost a record; said: how many
\* times `view_record_lost` was said.
VARIABLES rids, reqs, log, made, got, exp, losses, said

vars == <<rids, reqs, log, made, got, exp, losses, said>>

P == INSTANCE ViewPromise

Init ==
    /\ rids \in {"sent", "none"}
    /\ reqs = <<>>
    /\ log = {}
    /\ made = {}
    /\ got = {}
    /\ exp = {}
    /\ losses = 0
    /\ said = 0

Rec(r, part, q) ==
    [r |-> r, part |-> part, cache |-> q.cache, key |-> q.key, bot |-> q.bot, hole |-> q.hole]

\* The id origin gives the view of part `part` of request r it served: `og-rid` on a proved
\* connection, where the target sends one, else its own chain id.
OriginId(r, part) == <<IF rids = "sent" THEN "r" ELSE "c", r, part>>
\* The id a record carries: `og-rid`'s (a subrequest's own), or the log's own where none is sent.
RecId(x) == <<IF x.part = "sub" THEN "s" ELSE IF rids = "sent" THEN "r" ELSE "l", x.r, x.part>>

\* A visitor's request reaches the edge.
Edge(cache, key, bot, hole) ==
    /\ Len(reqs) < MaxReqs
    /\ hole \in HolesOf(rids)
    /\ LET r == Len(reqs) + 1
           q == [via |-> "edge", cache |-> cache, key |-> key, bot |-> bot, hole |-> hole]
           recs == {Rec(r, p, q) : p \in {"page", "sub"} \cup (IF hole = "none" THEN {} ELSE {"hole"})}
           served == IF cache = "origin" /\ ~bot
                     THEN {[id |-> OriginId(r, "page"), r |-> r, part |-> "page", right |-> TRUE,
                            via |-> "origin"]}
                          \cup (IF hole = "ok"
                                THEN {[id |-> OriginId(r, "hole"), r |-> r, part |-> "hole",
                                       right |-> TRUE, via |-> "origin"]}
                                ELSE {})
                     ELSE {} IN
       /\ reqs' = Append(reqs, q)
       /\ log' = log \cup recs
       /\ made' = made \cup recs
       /\ exp' = exp \cup served
    /\ UNCHANGED <<rids, got, losses, said>>

\* A request reaches origin directly, with `og-rid` naming request f (0: none).
Direct(bot, f) ==
    /\ Len(reqs) < MaxReqs
    /\ LET r == Len(reqs) + 1
           id == IF Bug("request_id_unproved") /\ f > 0 THEN <<"r", f, "page">> ELSE <<"c", r, "page">>
           served == IF bot THEN {}
                     ELSE {[id |-> id, r |-> r, part |-> "page", right |-> TRUE, via |-> "origin"]}
           posted == IF Bug("ingest_reachable_by_request")
                     THEN {[id |-> <<"q", r, "page">>, r |-> r, part |-> "page", right |-> TRUE,
                            via |-> "request"]}
                     ELSE {} IN
       /\ reqs' = Append(reqs, [via |-> "direct", cache |-> "origin", key |-> "none", bot |-> bot,
                                hole |-> "ok"])
       /\ exp' = exp \cup served \cup posted
    /\ UNCHANGED <<rids, log, made, got, losses, said>>

\* The CDN drops the record of part `part` of request r, while another of its parts stays.
Lose(r, part) ==
    /\ \E x \in log : x.r = r /\ x.part = part
    /\ \E y \in log : y.r = r /\ y.part \in Parts \ {part}
    /\ log' = {x \in log : ~(x.r = r /\ x.part = part)}
    /\ UNCHANGED <<rids, reqs, made, got, exp, losses, said>>

\* Whether the ingest exposes a record it was handed.
Exposes(x) ==
    /\ x.cache # "origin" \/ Bug("miss_ingested")
    /\ ~Bug("edge_hit_unexposed")
    /\ ~x.bot \/ Bug("bot_exposed")
    /\ CASE x.key = "right" -> TRUE
         [] x.key = "wrong" -> Bug("edge_view_trusted")
         [] OTHER -> ~Bug("ingest_trusts_empty_key")

\* The CDN delivers what is left of request r's records; the receiver hands them to the ingest.
Deliver(r) ==
    /\ \E x \in log : x.r = r
    /\ LET b == {x \in log : x.r = r}
           wrote == {"page"} \cup (IF reqs[r].hole = "none" THEN {} ELSE {"hole"})
           lost == \E p \in wrote : ~\E x \in b : x.part = p
           kept == {x \in b : /\ x.part # "sub" \/ Bug("subrequest_ingested")
                              /\ x.part # "hole" \/ x.hole = "ok" \/ Bug("fallback_hole_ingested")}
           new == {[id |-> RecId(x), r |-> x.r, part |-> IF x.part = "sub" THEN "page" ELSE x.part,
                    right |-> x.key # "wrong", via |-> "log"] : x \in {y \in kept : Exposes(y)}} IN
       /\ log' = log \ b
       /\ got' = got \cup b
       /\ exp' = exp \cup new
       /\ losses' = losses + (IF lost THEN 1 ELSE 0)
       /\ said' = said + (IF lost /\ ~Bug("lost_record_silent") THEN 1 ELSE 0)
    /\ UNCHANGED <<rids, reqs, made>>

App ==
    \/ \E c \in Caches, k \in Keys, b \in BOOLEAN, h \in AnyHole : Edge(c, k, b, h)
    \/ \E b \in BOOLEAN, f \in 0..MaxReqs : Direct(b, f)
    \/ \E r \in 1..MaxReqs, p \in Parts : Lose(r, p)
    \/ \E r \in 1..MaxReqs : Deliver(r)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* The exposures from the log of the view of part x.part of request x.r.
FromLog(x) == {e \in exp : e.r = x.r /\ e.part = x.part /\ e.via = "log"}

EdgeHitExposed ==
    /\ \A x \in made :
           x.part # "sub" /\ x.cache = "hit" =>
               P!EdgeHitExposed(Cardinality(FromLog(x)),
                                ~x.bot /\ (x.part = "page" \/ x.hole = "ok"),
                                x \in got, x.key # "wrong",
                                \A e \in FromLog(x) : e.right)
    /\ P!LossSaid(said, losses)
BotNotExposed == \A e \in exp : P!BotNotExposed(reqs[e.r].bot)
EdgeAndOriginOnce ==
    \A e1, e2 \in exp : P!EdgeAndOriginOnce(e1.r = e2.r /\ e1.part = e2.part, e1.id = e2.id)
IngestOnlyFromLogs == \A e \in exp : P!IngestOnlyFromLogs(e.via = "request")
====

---- MODULE KvsPublish ----
\* Node publication to a CloudFront KeyValueStore (packages/postrender/src/kvs.ts, the CloudFront
\* target's `publish`). Two processes, in two regions, each keep an ordered outbox of ops (one
\* batch is one op here). To send, a process takes the publish lease (`meta.put` `ifAbsent`, a
\* token per take), checks before each attempt that enough of its lease remains (else it releases
\* its own lease and takes it again), reads the store's ETag and sends `UpdateKeys` with `If-Match`:
\* a stale ETag is a 409, read again and retried. With its outbox empty it releases the lease,
\* deleting only its own token. Another app sharing the store writes it too (moving the ETag).
\*
\* The store holds the app's build pointer `<app>.b` and one node per build (`<app>.n.<build8>`).
\* A request whose node disagrees with origin's walk (short: no node or a leaf where origin reads
\* a vary; deep: a node where origin's page now reads none) queues the repair in its process's
\* outbox. A deploy queues the new build's node and then the pointer; after the drain, a sweep of
\* the old build's keys follows.
\*
\* Not modelled: batches of many ops (one op per batch, so their order shows), the store's size cap,
\* an attempt's answer lost after it landed (a retry of the same op, idempotent), the lease store's
\* own failures, the publish policy's give-up (a node given up is repaired by the next request), a
\* content change racing a repair already queued for the same node (the next request repairs it
\* again), the route nodes' election (EdgeWalk's route node), and the sweep's second run an hour
\* later.
EXTENDS Sequences, Prelude, Planted

Processes == {"p1", "p2"}
Vals == {"v", "leaf"}

\* proc: each process's publisher (idle, holding the lease, or sending a batch). held: what it
\* believes is left of its lease (none, long, short). out: its outbox of ops ([key, val, build]).
\* fresh: its batch's ETag is still the store's. safe: its batch started with enough lease left.
\* lease: whose token the lease store holds. waned: a lease ran short once. kvs: the store
\* (pointer, the build 1 node, the build 2 node). build: the deployed build; slot2: the key the new
\* build's node goes to. drained: the deploy drain passed. truth: the node origin's walk reads at
\* that step (a vary, or the leaf). shown: a request showed a disagreement. other: another app wrote
\* the store. acked: the puts counted done, not since put over. pub2: the new build's node puts
\* counted done, not since put over.
VARIABLES proc, held, out, fresh, safe, lease, waned, kvs, build, slot2, drained, truth, shown,
    other, acked, pub2

vars == <<proc, held, out, fresh, safe, lease, waned, kvs, build, slot2, drained, truth, shown,
          other, acked, pub2>>

P == INSTANCE KvsPublishPromise

Init ==
    /\ proc = [p \in Processes |-> "idle"]
    /\ held = [p \in Processes |-> "none"]
    /\ out = [p \in Processes |-> <<>>]
    /\ fresh = [p \in Processes |-> FALSE]
    /\ safe = [p \in Processes |-> FALSE]
    /\ lease = "none"
    /\ waned = FALSE
    /\ kvs \in [ptr : {"b1"}, n1 : {"none", "v"}, n2 : {"none"}]
    /\ build = "b1"
    /\ slot2 = "n2"
    /\ drained = FALSE
    /\ truth = "v"
    /\ shown = FALSE
    /\ other = FALSE
    /\ acked = {}
    /\ pub2 = {}

KV(k) == IF k = "n1" THEN kvs.n1 ELSE IF k = "n2" THEN kvs.n2 ELSE kvs.ptr

\* The node key the edges read: the pointer's build's.
Slot == IF kvs.ptr = "b1" THEN "n1" ELSE slot2

\* Some outbox holds an op for key k.
Queued(k) == \E p \in Processes : \E i \in 1..Len(out[p]) : out[p][i].key = k
NodeQueued == \E p \in Processes : \E i \in 1..Len(out[p]) : out[p][i].key \in {"n1", "n2"}

\* A CloudFront request at p's region, with the edges on the deployed build: its node disagrees with
\* origin's walk, and p queues the repair (with deep_unrepaired, only a short one).
Req(p) ==
    /\ kvs.ptr = build /\ KV(Slot) # truth /\ ~Queued(Slot)
    /\ shown' = TRUE
    /\ out' = IF truth = "leaf" /\ Bug("deep_unrepaired") THEN out
              ELSE [out EXCEPT ![p] = Append(@, [key |-> Slot, val |-> truth, b |-> build])]
    /\ UNCHANGED <<proc, held, fresh, safe, lease, waned, kvs, build, slot2, drained, truth, other, acked, pub2>>

\* A deploy: p1's deploy check queues the new build's node, then the pointer.
Deploy ==
    /\ build = "b1"
    /\ build' = "b2"
    /\ LET slot == IF Bug("delete_overtakes_new_build_put") THEN "n1" ELSE "n2"
           node == [key |-> slot, val |-> truth, b |-> "b2"]
           ptr == [key |-> "ptr", val |-> "b2", b |-> "b2"] IN
       /\ slot2' = slot
       /\ out' = [out EXCEPT !["p1"] =
                    IF Bug("pointer_before_nodes") THEN @ \o <<ptr, node>> ELSE @ \o <<node, ptr>>]
    /\ UNCHANGED <<proc, held, fresh, safe, lease, waned, kvs, drained, truth, shown, other, acked, pub2>>

\* The deploy drain passes: p1 queues the sweep of the old build's keys.
Drain ==
    /\ build = "b2" /\ ~drained
    /\ drained' = TRUE
    /\ out' = [out EXCEPT !["p1"] = Append(@, [key |-> "sweep", val |-> "none", b |-> "b1"])]
    /\ UNCHANGED <<proc, held, fresh, safe, lease, waned, kvs, build, slot2, truth, shown, other, acked, pub2>>

\* The page's content changes so that it reads no vary at that step (no repair of it queued).
Changes ==
    /\ truth = "v" /\ ~NodeQueued
    /\ truth' = "leaf"
    /\ shown' = FALSE
    /\ UNCHANGED <<proc, held, out, fresh, safe, lease, waned, kvs, build, slot2, drained, other, acked, pub2>>

\* Time passes: p's lease runs short (once).
Wanes(p) ==
    /\ ~waned /\ held[p] = "long"
    /\ waned' = TRUE
    /\ held' = [held EXCEPT ![p] = "short"]
    /\ UNCHANGED <<proc, out, fresh, safe, lease, kvs, build, slot2, drained, truth, shown, other, acked, pub2>>

\* The lease store's entry expires: not while its holder sends a batch it started with enough left.
Expires ==
    /\ lease # "none"
    /\ held[lease] = "short"
    /\ ~(proc[lease] = "sending" /\ safe[lease])
    /\ lease' = "none"
    /\ UNCHANGED <<proc, held, out, fresh, safe, waned, kvs, build, slot2, drained, truth, shown, other, acked, pub2>>

\* Another app writes the store: every batch in flight now carries a stale ETag.
Other ==
    /\ ~other
    /\ other' = TRUE
    /\ fresh' = [p \in Processes |-> FALSE]
    /\ UNCHANGED <<proc, held, out, safe, lease, waned, kvs, build, slot2, drained, truth, shown, acked, pub2>>

App ==
    \/ \E p \in Processes : Req(p)
    \/ Deploy
    \/ Drain
    \/ Changes
    \/ \E p \in Processes : Wanes(p)
    \/ Expires
    \/ Other

\* p takes the lease, free.
Take(p) ==
    /\ proc[p] = "idle" /\ out[p] # <<>> /\ lease = "none"
    /\ lease' = p
    /\ held' = [held EXCEPT ![p] = "long"]
    /\ proc' = [proc EXCEPT ![p] = "has"]
    /\ UNCHANGED <<out, fresh, safe, waned, kvs, build, slot2, drained, truth, shown, other, acked, pub2>>

\* p lets its lease go: its own token only (with release_other_holder, whoever's is there).
Lets(p) ==
    /\ lease' = IF lease = p \/ Bug("release_other_holder") THEN "none" ELSE lease
    /\ held' = [held EXCEPT ![p] = "none"]
    /\ proc' = [proc EXCEPT ![p] = "idle"]

\* p, holding the lease, starts its next batch when enough of the lease is left (it reads the ETag);
\* else it lets the lease go, to take it again.
Attempt(p) ==
    /\ proc[p] = "has" /\ out[p] # <<>>
    /\ IF held[p] = "long" \/ Bug("work_past_lease")
       THEN /\ proc' = [proc EXCEPT ![p] = "sending"]
            /\ fresh' = [fresh EXCEPT ![p] = TRUE]
            /\ safe' = [safe EXCEPT ![p] = (held[p] = "long")]
            /\ UNCHANGED <<held, lease>>
       ELSE Lets(p) /\ UNCHANGED <<fresh, safe>>
    /\ UNCHANGED <<out, waned, kvs, build, slot2, drained, truth, shown, other, acked, pub2>>

\* What an op does to the store.
Applied(op) ==
    CASE op.key = "sweep" ->
            [kvs EXCEPT !.n1 = "none", !.n2 = IF Bug("build_prefix_shared") THEN "none" ELSE @]
      [] op.key = "ptr" -> [kvs EXCEPT !.ptr = op.val]
      [] op.key = "n1" -> [kvs EXCEPT !.n1 = op.val]
      [] OTHER -> [kvs EXCEPT !.n2 = op.val]

\* p's batch is answered: applied with its ETag still the store's (and every other batch in flight
\* is now stale), or a 409, read again and retried (with kvs_409, counted done).
Lands(p) ==
    /\ proc[p] = "sending"
    /\ LET op == Head(out[p])
           puts == {a \in acked : a.key # op.key} \cup (IF op.key = "sweep" THEN {} ELSE {op})
           puts2 == {a \in pub2 : a.key # op.key} \cup (IF op.b = "b2" /\ op.key # "ptr" THEN {op} ELSE {}) IN
       IF fresh[p]
       THEN /\ kvs' = Applied(op)
            /\ out' = [out EXCEPT ![p] = Tail(@)]
            /\ fresh' = [q \in Processes |-> FALSE]
            /\ acked' = IF op.key = "sweep" THEN {a \in acked : a.key # "n1"} ELSE puts
            /\ pub2' = IF op.key = "sweep" THEN pub2 ELSE puts2
       ELSE IF Bug("kvs_409")
       THEN /\ out' = [out EXCEPT ![p] = Tail(@)]
            /\ acked' = puts
            /\ pub2' = puts2
            /\ UNCHANGED <<kvs, fresh>>
       ELSE UNCHANGED <<kvs, out, fresh, acked, pub2>>
    /\ proc' = [proc EXCEPT ![p] = "has"]
    /\ UNCHANGED <<held, safe, lease, waned, build, slot2, drained, truth, shown, other>>

\* p's outbox is empty: it lets the lease go (with release_skipped, it keeps it).
Release(p) ==
    /\ proc[p] = "has" /\ out[p] = <<>>
    /\ IF Bug("release_skipped")
       THEN /\ held' = [held EXCEPT ![p] = "none"]
            /\ proc' = [proc EXCEPT ![p] = "idle"]
            /\ UNCHANGED lease
       ELSE Lets(p)
    /\ UNCHANGED <<out, fresh, safe, waned, kvs, build, slot2, drained, truth, shown, other, acked, pub2>>

\* What is owed: each process's outbox is sent, and its lease let go; and a disagreement a request
\* showed heals (by the processes' steps: the repair it queued lands).
Owers == Processes \cup {"repair"}
Busy(o) ==
    \/ o \in Processes /\ (out[o] # <<>> \/ proc[o] # "idle")
    \/ o = "repair" /\ shown /\ KV(Slot) # truth
OwedBy(o) ==
    \/ o \in Processes /\ Take(o)
    \/ o \in Processes /\ Attempt(o)
    \/ o \in Processes /\ Lands(o)
    \/ o \in Processes /\ Release(o)

NoLostPut == \A a \in acked : P!NoLostPut(KV(a.key) = a.val)
OneWriterWhileLeased ==
    \A p, q \in Processes : p # q => P!OneWriterWhileLeased(proc[p] = "sending" /\ proc[q] = "sending")
SweepAfterDrain == \A a \in pub2 : P!SweepAfterDrain(KV(a.key) = a.val)
PointerAfterNodes == P!PointerAfterNodes(kvs.ptr = "b2", KV(slot2) # "none")
RepairHeals == P!Unhealed(shown, KV(Slot) = truth) ~> P!Healed(shown, KV(Slot) = truth)
====

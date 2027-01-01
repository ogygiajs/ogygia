---- MODULE StoredPage ----
\* One stored page of postrender, kept by core's vary store (packages/core/src/server/vary-store.ts
\* and vary-commit.ts, for a resource of kind `page`; packages/postrender/src/postrender.ts reads
\* and settles it), asked for by GETs while an editor clears it, in one process. There is one fence:
\* the ticket's stamp, checked at the commit's start, after its puts, and at every hit.
\*
\* The page reads one vary, `f`, with the values "a" and "b". A GET comes with its value and walks
\* the store: with no node at the root it misses there; with one it reads its value's leaf. The
\* walk is sent (its read of the root), then lands, then answers. It lands in one step: the root's
\* read lands and, with a node there, the leaf's read is sent and lands with it, so the leaf's read
\* is sent as the walk lands. A copy that answers is served (a hit), unless a ticket of the page is
\* retracting (committing, its stamp moved, until its re-evicts end) when the leaf's read is sent
\* or when the walk answers. A miss joins the flight of its walk (the root's, or its value's
\* leaf's), or opens it with a ticket stamped with the fence and renders.
\*
\* A render that ends checks the fence: moved, it stores nothing and its ticket ends. Else the
\* commit reads the root and puts the node (if none was there, or the one there ends before the
\* leaf would) and its leaf (`ifOlderThan`: a leaf written before the ticket was made is
\* replaced, not one written since), together, and once
\* the puts answer checks the fence again: moved, it evicts the page again when a put may have
\* written (the commit's re-evict), and once that answers, its puts all settled, it evicts the page
\* a second time, whole, and the ticket ends. The ticket's one end answers its flight: with what it
\* stored, or with nothing. Its visitor is sent its render as the render ends, before the commit;
\* the design hands it over at the ticket's end, the same version. A joiner told what was stored
\* is served it when the leaf is of its own value; else it walks again. A joiner told nothing
\* renders alone, stored nowhere.
\*
\* A clear (`invalidate(path)`, the store's `evict`) bumps the fence and drops the page's flights,
\* in one step: the requests that joined them walk again. Then it evicts the page at the store
\* (the evict sent, landed, answered). A ticket is fresh only while its stamp is the fence, no
\* clear's evict is out and no other ticket retracts: either evict may land after its put. A
\* ticket made while the evict was out renders the page after the clear, so once it answered the
\* fence need not move again (VaryTree's design is the same).
\*
\* The table this replaces (postrender spec §29.11, "One fence"): a clear ends the page's flight
\* (the evict's `flights.drop`); a stale render that has not put stores nothing (the commit's first
\* fence check); a stale render whose put was out takes it back (the commit's re-evict after the
\* fence check after its puts); `retracting` (the walk's retracting check, at send and at answer).
\*
\* Not modelled: a second process (VaryTree's), refusals (a render that read something personal, a
\* non-200: stored nowhere, joiners told nothing), the build label and the TTL, hosts, clears by
\* prefix or source (each drops this page's flights as a path does), the edges' purges, streamed
\* pages (StreamedStore), a commit's timeout and its failures (VaryTree), the put's node and leaf
\* landing apart (VaryTree), and a value no owner can recompute yet (a final miss: VaryTree).
EXTENDS Prelude, Planted, Integers

CONSTANTS MaxReqs, MaxClears

Reqs == 1..MaxReqs
Versions == 0..MaxClears
None == -1
Values == {"a", "b"}
Keys == {"root", "a", "b"}

\* ph: each request ("idle", "get": its walk out, "wait": joined a flight, "render": rendering
\* with a ticket, "put": its put out, "re": its re-evict out, "alone": rendering with no ticket,
\* "done"). call: the store call of its phase ("none", "sent", "landed"). vec: its value. w: the
\* key its walk stopped at, its flight's key. snap: the version its walk read (None: a miss).
\* tainted: a ticket retracted when its leaf's read was sent. ep: the version its render renders
\* (the clears started when its ticket was made); st: its ticket's stamp (the fence then). wrote:
\* its leaf put wrote. pn: its commit put the node (none was there when it read the root). on: the
\* request whose flight it joined. since: the clears answered when it came. got, gv: the version
\* it was answered with (None: not yet), and whether that copy is of its own value. pre: the
\* requests that had committed when its ticket was made (a leaf they wrote was written before it
\* began). fl: each key's flight (the request whose ticket it is; 0: none). node: the root names
\* f. leaf: each value's stored version (None: none). by: the request whose commit wrote each key.
\* epoch: clears started; fence: the local fence, moved as a clear starts and as a commit evicts
\* again; cleared: clears answered; cph: the clear's evict ("idle", "sent", "landed"). kept: each
\* value's version the last stored commit stored.
VARIABLES ph, call, vec, w, snap, tainted, ep, st, wrote, pn, on, since, got, gv, fl, node,
          leaf, by, pre, epoch, fence, cleared, cph, kept

vars == <<ph, call, vec, w, snap, tainted, ep, st, wrote, pn, on, since, got, gv, fl, node,
          leaf, by, pre, epoch, fence, cleared, cph, kept>>

P == INSTANCE StoredPagePromise
V == INSTANCE VaryTreePromise

Init ==
    /\ ph = [r \in Reqs |-> "idle"]
    /\ call = [r \in Reqs |-> "none"]
    /\ vec = [r \in Reqs |-> "a"]
    /\ w = [r \in Reqs |-> "root"]
    /\ snap = [r \in Reqs |-> None]
    /\ tainted = [r \in Reqs |-> FALSE]
    /\ ep = [r \in Reqs |-> 0]
    /\ st = [r \in Reqs |-> 0]
    /\ wrote = [r \in Reqs |-> FALSE]
    /\ pn = [r \in Reqs |-> FALSE]
    /\ on = [r \in Reqs |-> 0]
    /\ since = [r \in Reqs |-> 0]
    /\ got = [r \in Reqs |-> None]
    /\ gv = [r \in Reqs |-> TRUE]
    /\ fl = [k \in Keys |-> 0]
    /\ node = FALSE
    /\ leaf = [v \in Values |-> None]
    /\ by = [k \in Keys |-> 0]
    /\ pre = [r \in Reqs |-> {}]
    /\ epoch = 0
    /\ fence = 0
    /\ cleared = 0
    /\ cph = "idle"
    /\ kept = [v \in Values |-> None]

\* A ticket is committing and its stamp is older than the fence f: until its re-evict ends, a
\* hit of the page is refused.
RetractingAt(f) == \E r \in Reqs : ph[r] = "re" \/ (ph[r] = "put" /\ st[r] < f)
Retracting == RetractingAt(fence)

\* r's ticket is fresh: its stamp is the fence, no clear's evict of the page is out, and no ticket
\* of the page retracts (an evict out, or one a retracting ticket will send, may land after r's
\* put and take it out; with put_during_evict, its stamp alone).
Fresh(r) == st[r] = fence /\ (Bug("put_during_evict") \/ (cph = "idle" /\ ~Retracting))

Joined(r) == {q \in Reqs : ph[q] = "wait" /\ on[q] = r}

\* A GET comes, with its value, and sends its walk.
Get(r, v) ==
    /\ ph[r] = "idle"
    /\ ph' = [ph EXCEPT ![r] = "get"]
    /\ call' = [call EXCEPT ![r] = "sent"]
    /\ vec' = [vec EXCEPT ![r] = v]
    /\ since' = [since EXCEPT ![r] = cleared]
    /\ UNCHANGED <<w, snap, tainted, ep, st, wrote, pn, on, got, gv, fl, node, leaf, epoch, fence,
                   cleared, cph, kept, by, pre>>

\* A clear starts: the fence is bumped and the page's flights are dropped (with
\* clear_keeps_flight, they stay); the requests that joined them walk again (with joiners_hang,
\* they wait on). Its evict is sent.
Clear ==
    LET drop == ~Bug("clear_keeps_flight")
        J == IF drop /\ ~Bug("joiners_hang") THEN {r \in Reqs : ph[r] = "wait"} ELSE {}
    IN
    /\ cph = "idle"
    /\ epoch < MaxClears
    /\ epoch' = epoch + 1
    /\ fence' = fence + 1
    /\ cph' = "sent"
    /\ fl' = IF drop THEN [k \in Keys |-> 0] ELSE fl
    /\ ph' = [r \in Reqs |-> IF r \in J THEN "get" ELSE ph[r]]
    /\ call' = [r \in Reqs |-> IF r \in J THEN "sent" ELSE call[r]]
    /\ UNCHANGED <<vec, w, snap, tainted, ep, st, wrote, pn, on, since, got, gv, node, leaf,
                   cleared, kept, by, pre>>

App ==
    \/ \E r \in Reqs, v \in Values : Get(r, v)
    \/ Clear

\* r's walk reads the store: the root, then, if the root names f, its value's leaf, whose read is
\* sent now: it is held against a ticket retracting now.
GetLands(r) ==
    /\ ph[r] = "get"
    /\ call[r] = "sent"
    /\ call' = [call EXCEPT ![r] = "landed"]
    /\ w' = [w EXCEPT ![r] = IF node THEN vec[r] ELSE "root"]
    /\ snap' = [snap EXCEPT ![r] = IF node THEN leaf[vec[r]] ELSE None]
    /\ tainted' = [tainted EXCEPT ![r] = node /\ Retracting]
    /\ UNCHANGED <<ph, vec, ep, st, wrote, pn, on, since, got, gv, fl, node, leaf, epoch, fence,
                   cleared, cph, kept, by, pre>>

\* r's walk answers: a copy is served, unless a ticket retracts now or did when its leaf's read was
\* sent (with retract_checked_late, only now; with no_retract_check, never); else r joins its
\* walk's flight or opens it (with no_join, it renders whatever is in flight).
GetAnswers(r) ==
    LET k == w[r]
        hit == /\ snap[r] # None
               /\ \/ Bug("no_retract_check")
                  \/ ~Retracting /\ (~tainted[r] \/ Bug("retract_checked_late"))
    IN
    /\ ph[r] = "get"
    /\ call[r] = "landed"
    /\ call' = [call EXCEPT ![r] = "none"]
    /\ IF hit
       THEN /\ ph' = [ph EXCEPT ![r] = "done"]
            /\ got' = [got EXCEPT ![r] = snap[r]]
            /\ gv' = [gv EXCEPT ![r] = TRUE]
            /\ UNCHANGED <<ep, st, on, fl, pre>>
       ELSE IF fl[k] # 0 /\ ~Bug("no_join")
       THEN /\ ph' = [ph EXCEPT ![r] = "wait"]
            /\ on' = [on EXCEPT ![r] = fl[k]]
            /\ UNCHANGED <<ep, st, fl, got, gv, pre>>
       ELSE /\ ph' = [ph EXCEPT ![r] = "render"]
            /\ ep' = [ep EXCEPT ![r] = epoch]
            /\ st' = [st EXCEPT ![r] = fence]
            /\ fl' = IF fl[k] = 0 THEN [fl EXCEPT ![k] = r] ELSE fl
            /\ pre' = [pre EXCEPT ![r] = {q \in Reqs : ph[q] \in {"put", "re", "done"}}]
            /\ UNCHANGED <<on, got, gv>>
    /\ UNCHANGED <<vec, w, snap, tainted, wrote, pn, since, node, leaf, epoch, fence, cleared, cph,
                   kept, by>>

\* r ends its ticket: it is sent its own render, its flight (if still out) is answered, and its
\* joiners are told: what was stored (a joiner of its own value is served it, with
\* join_serves_opener any joiner is; any other walks again), or nothing (they render alone; with
\* join_unwoken, a stored outcome is never told).
End(r, stored) ==
    LET J == IF \E k \in Keys : fl[k] = r THEN Joined(r) ELSE {}
        told == stored /\ ~Bug("join_unwoken")
        served(q) == told /\ ((wrote[r] /\ vec[q] = vec[r]) \/ Bug("join_serves_opener"))
        again(q) == told /\ ~served(q)
    IN
    /\ ph' = [q \in Reqs |-> IF q = r \/ (q \in J /\ served(q)) THEN "done"
                             ELSE IF q \in J /\ again(q) THEN "get"
                             ELSE IF q \in J /\ ~stored THEN "alone"
                             ELSE ph[q]]
    /\ call' = [q \in Reqs |-> IF q \in J /\ again(q) THEN "sent"
                               ELSE IF q = r THEN "none" ELSE call[q]]
    /\ got' = [q \in Reqs |-> IF q = r \/ (q \in J /\ served(q)) THEN ep[r] ELSE got[q]]
    /\ gv' = [q \in Reqs |-> IF q \in J /\ served(q) THEN vec[q] = vec[r]
                             ELSE IF q = r THEN TRUE ELSE gv[q]]
    /\ ep' = [q \in Reqs |-> IF q \in J /\ ~stored THEN epoch ELSE ep[q]]
    /\ fl' = [k \in Keys |-> IF fl[k] = r THEN 0 ELSE fl[k]]
    /\ UNCHANGED <<st, tainted, pn, by, pre>>

\* r's render ends and the commit checks the fence: moved, it stores nothing and the ticket ends;
\* else it reads the root and puts its leaf, and the node if none was there or the one there ends
\* before r's leaf would: written before r's ticket was made (both last the store's ttl, the node
\* from when it was written, the leaf from when its ticket was made).
Respond(r) ==
    /\ ph[r] = "render"
    /\ IF ~Fresh(r)
       THEN /\ End(r, FALSE)
            /\ UNCHANGED <<wrote>>
       ELSE /\ ph' = [ph EXCEPT ![r] = "put"]
            /\ call' = [call EXCEPT ![r] = "sent"]
            /\ wrote' = [wrote EXCEPT ![r] = FALSE]
            /\ pn' = [pn EXCEPT ![r] = ~node \/ by["root"] \in pre[r]]
            /\ UNCHANGED <<tainted, got, gv, ep, st, fl>>
    /\ UNCHANGED <<vec, w, snap, on, since, node, leaf, epoch, fence, cleared, cph, kept, by, pre>>

\* r renders alone, stored nowhere, and is sent it.
AloneEnds(r) ==
    /\ ph[r] = "alone"
    /\ ph' = [ph EXCEPT ![r] = "done"]
    /\ got' = [got EXCEPT ![r] = ep[r]]
    /\ gv' = [gv EXCEPT ![r] = TRUE]
    /\ UNCHANGED <<call, vec, w, snap, tainted, ep, st, wrote, pn, on, since, fl, node, leaf, epoch,
                   fence, cleared, cph, kept, by, pre>>

\* r's puts land: the node if it put one (whatever is there), and the leaf where none is or the
\* one there was written before r's ticket was made (`ifOlderThan: started`; a leaf written since,
\* of any version, is kept); or its re-evict lands: the page is gone.
Lands(r) ==
    LET older == leaf[vec[r]] = None \/ by[vec[r]] \in pre[r]
    IN
    /\ ph[r] \in {"put", "re"}
    /\ call[r] = "sent"
    /\ call' = [call EXCEPT ![r] = "landed"]
    /\ IF ph[r] = "put"
       THEN /\ node' = (node \/ pn[r])
            /\ leaf' = IF older THEN [leaf EXCEPT ![vec[r]] = ep[r]] ELSE leaf
            /\ by' = [by EXCEPT !["root"] = IF pn[r] THEN r ELSE @,
                                ![vec[r]] = IF older THEN r ELSE @]
            /\ wrote' = [wrote EXCEPT ![r] = older]
       ELSE /\ node' = FALSE
            /\ leaf' = [v \in Values |-> None]
            /\ UNCHANGED <<wrote, by>>
    /\ UNCHANGED <<ph, vec, w, snap, tainted, ep, st, pn, on, since, got, gv, fl, epoch, fence,
                   cleared, cph, kept, pre>>

\* r's puts answer, and the commit checks the fence again (with fence_checked_before_puts_only,
\* not): moved, it evicts the page again when a put may have written (with no_retract, it stores
\* and ends), through the store's evict: the fence moves and the flights are dropped, their
\* joiners walk again; moved with nothing written, the ticket ends; else it is stored and the
\* ticket ends.
PutAnswers(r) ==
    LET moved == ~Fresh(r) /\ ~Bug("fence_checked_before_puts_only")
    IN
    /\ ph[r] = "put"
    /\ call[r] = "landed"
    /\ IF moved /\ ~Bug("no_retract")
       THEN IF wrote[r] \/ pn[r]
            THEN LET J == {q \in Reqs : ph[q] = "wait"} IN
                 /\ ph' = [q \in Reqs |-> IF q = r THEN "re" ELSE IF q \in J THEN "get" ELSE ph[q]]
                 /\ call' = [q \in Reqs |-> IF q = r \/ q \in J THEN "sent" ELSE call[q]]
                 /\ fence' = fence + 1
                 /\ fl' = [k \in Keys |-> 0]
                 /\ UNCHANGED <<got, gv, ep, st, tainted, pn, kept>>
            ELSE /\ End(r, FALSE)
                 /\ UNCHANGED <<fence, kept>>
       ELSE /\ End(r, TRUE)
            /\ kept' = IF wrote[r] THEN [kept EXCEPT ![vec[r]] = ep[r]] ELSE kept
            /\ UNCHANGED fence
    /\ UNCHANGED <<vec, w, snap, wrote, on, since, node, leaf, epoch, cleared, cph, by, pre>>

\* r's re-evict answers; its puts all settled, so the commit evicts the page a second time, whole
\* (the fence moves, the flights are dropped and their joiners walk again, the page is gone), and
\* the ticket ends.
ReAnswers(r) ==
    LET J == {q \in Reqs : ph[q] = "wait"} IN
    /\ ph[r] = "re"
    /\ call[r] = "landed"
    /\ ph' = [q \in Reqs |-> IF q = r THEN "done" ELSE IF q \in J THEN "get" ELSE ph[q]]
    /\ call' = [q \in Reqs |-> IF q = r THEN "none" ELSE IF q \in J THEN "sent" ELSE call[q]]
    /\ got' = [got EXCEPT ![r] = ep[r]]
    /\ gv' = [gv EXCEPT ![r] = TRUE]
    /\ fence' = fence + 1
    /\ fl' = [k \in Keys |-> 0]
    /\ node' = FALSE
    /\ leaf' = [v \in Values |-> None]
    /\ UNCHANGED <<vec, w, snap, tainted, ep, st, wrote, pn, on, since, epoch, cleared, cph, kept,
                   by, pre>>

\* The clear's evict lands.
ClearLands ==
    /\ cph = "sent"
    /\ cph' = "landed"
    /\ node' = FALSE
    /\ leaf' = [v \in Values |-> None]
    /\ UNCHANGED <<ph, call, vec, w, snap, tainted, ep, st, wrote, pn, on, since, got, gv, fl,
                   epoch, fence, cleared, kept, by, pre>>

\* The clear's evict answers.
ClearAnswers ==
    /\ cph = "landed"
    /\ cph' = "idle"
    /\ cleared' = cleared + 1
    /\ UNCHANGED <<ph, call, vec, w, snap, tainted, ep, st, wrote, pn, on, since, got, gv, fl, node,
                   leaf, epoch, fence, kept, by, pre>>

\* Each request is owed what it started: its walk, its render, its commit. The clear is owed its
\* evict.
Owers == {<<"clear", 0>>} \cup {<<"req", r>> : r \in Reqs}
Busy(o) == IF o[1] = "clear" THEN cph # "idle" ELSE P!Asked(ph[o[2]])
OwedBy(o) ==
    \/ o[1] = "clear" /\ (ClearLands \/ ClearAnswers)
    \/ o[1] = "req" /\ (GetLands(o[2]) \/ GetAnswers(o[2]) \/ Respond(o[2]) \/ AloneEnds(o[2]))
    \/ o[1] = "req" /\ (Lands(o[2]) \/ PutAnswers(o[2]) \/ ReAnswers(o[2]))

\* Nothing is out: no store call and no clear.
Quiet == cph = "idle" /\ \A r \in Reqs : call[r] = "none"

NotBefore == \A r \in Reqs : P!NotBefore(ph[r] = "done", got[r], since[r])
NotKept == \A v \in Values : P!NotKept(leaf[v] # None /\ leaf[v] < epoch, Quiet)
LetGo == P!LetGo(\E r \in Reqs : ph[r] = "wait" /\ ep[on[r]] < epoch)
Once ==
    \A r \in Reqs :
        ph[r] = "render"
            => P!Once(Cardinality({q \in Reqs : ph[q] = "render" /\ ep[q] = ep[r]
                                                /\ vec[q] = vec[r]}))
Stored ==
    \A v \in Values : P!Stored(kept[v] = epoch, node /\ leaf[v] = epoch, Quiet)
JoinOwnVariant == \A r \in Reqs : V!NeverWrongLeaf(ph[r] = "done", gv[r])
Answered == \A r \in Reqs : P!Asked(ph[r]) ~> P!Answered(ph[r])
====

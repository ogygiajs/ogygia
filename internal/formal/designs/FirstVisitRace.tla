---- MODULE FirstVisitRace ----
\* A browser's first requests, in parallel, with no edge in front (packages/core/src/server/
\* visitor.ts: `browserId`, core's `browser:` owner and its `persist`; packages/flags/src/session.ts:
\* a chain's memo and flags' `persist`).
\*
\* One browser sends its requests (the app's step: a document, a speculation prefetch, a hole), each
\* with the cookies the browser holds as it sends. A request's render reads its flags (each read its
\* step): a pure flag, hashed from `og-vid`, and a sticky one a vendor decides, recorded in `og-a`.
\* The first read of a chain with no `og-vid` mints one; each chain decides each flag once (its
\* memo): the sticky flag from the `og-a` entry it carries, else from the vendor's answer. The
\* answer persists the chain's minted `og-vid` and the sticky entry when it changed (its step). The
\* browser receives an answer (its step, in any order) and keeps the last line of each cookie.
\*
\* Not modelled: an edge that mints `og-vid` first (it removes the race: EdgeWalk's), consent
\* (without it nothing is minted and every hashed flag reads control), the request kinds apart (each
\* is a `self` chain that may mint), `og-a`'s signing, stamps and bounds (StoredAssignment's), and
\* a page store hit (its walk's varies are noted as a render's reads are).
EXTENDS Prelude, Planted

CONSTANTS MaxReqs, MaxReads

Arms == {"a", "b"}
None == "none"

\* The arm the pure flag hashes an `og-vid` to (ids are minted 1, 2, ...).
Hash(v) == IF v % 2 = 1 THEN "a" ELSE "b"

\* jar: the browser's cookies, its `og-vid` (0: none) and its `og-a` entry of the sticky flag.
\* req: each request: where it is (`new`, `sent`, `answered`, `received`), the cookies it carried,
\* whether the browser had heard a response when it was sent, its chain's memo (the `og-vid` it
\* minted or read, each flag's decision), its reads and what each rendered, and the lines its
\* answer persisted. mints: the ids minted so far. last: the memo of the chain that read last.
VARIABLES jar, req, mints, last

vars == <<jar, req, mints, last>>

P == INSTANCE FirstVisitRacePromise

Fresh == [ph |-> "new", ck |-> [vid |-> 0, s |-> None], after |-> FALSE,
          vid |-> 0, p |-> None, s |-> None, n |-> 0, seen |-> {},
          lv |-> 0, ls |-> None]

Init ==
    /\ jar = [vid |-> 0, s |-> None]
    /\ req = [r \in 1..MaxReqs |-> Fresh]
    /\ mints = 0
    /\ last = [vid |-> 0, s |-> None]

\* The browser sends request r (in order) with the cookies it holds.
Send(r) ==
    /\ req[r].ph = "new"
    /\ \A q \in 1..MaxReqs : q < r => req[q].ph # "new"
    /\ req' = [req EXCEPT ![r].ph = "sent", ![r].ck = jar,
                          ![r].after = \E q \in 1..MaxReqs : req[q].ph = "received"]
    /\ UNCHANGED <<jar, mints, last>>

\* Request r's render reads its flags; the vendor answers v if it is asked.
Read(r, v) ==
    /\ req[r].ph = "sent"
    /\ req[r].n < MaxReads
    /\ LET q == req[r]
           mint == q.ck.vid = 0 /\ (q.vid = 0 \/ Bug("mint_per_read"))
           vid == IF q.ck.vid > 0 THEN q.ck.vid ELSE IF mint THEN mints + 1 ELSE q.vid
           p == IF q.p # None THEN q.p ELSE Hash(vid)
           s == IF q.s # None THEN q.s
                ELSE IF q.ck.s # None /\ ~Bug("entry_ignored") THEN q.ck.s
                ELSE v IN
       /\ req' = [req EXCEPT ![r].vid = vid, ![r].p = p, ![r].s = s, ![r].n = q.n + 1,
                             ![r].seen = q.seen \cup {[p |-> p, s |-> s]}]
       /\ mints' = IF mint THEN mints + 1 ELSE mints
       /\ last' = [vid |-> vid, s |-> s]
    /\ UNCHANGED jar

\* Request r's answer persists its chain's state: the `og-vid` it minted and the sticky entry when
\* it differs from the one the request carried.
Answer(r) ==
    /\ req[r].ph = "sent"
    /\ req[r].n > 0
    /\ LET q == req[r]
           m == IF Bug("persist_from_other_chain") THEN last ELSE [vid |-> q.vid, s |-> q.s] IN
       req' = [req EXCEPT ![r].ph = "answered",
                          ![r].lv = IF m.vid # q.ck.vid THEN m.vid ELSE 0,
                          ![r].ls = IF m.s # q.ck.s THEN m.s ELSE None]
    /\ UNCHANGED <<jar, mints, last>>

\* The browser receives request r's answer and keeps its cookie lines.
Receive(r) ==
    /\ req[r].ph = "answered"
    /\ req' = [req EXCEPT ![r].ph = "received"]
    /\ jar' = [vid |-> IF req[r].lv > 0 THEN req[r].lv ELSE jar.vid,
               s |-> IF req[r].ls # None THEN req[r].ls ELSE jar.s]
    /\ UNCHANGED <<mints, last>>

App ==
    \/ \E r \in 1..MaxReqs : Send(r)
    \/ \E r \in 1..MaxReqs, v \in Arms : Read(r, v)
    \/ \E r \in 1..MaxReqs : Answer(r)
    \/ \E r \in 1..MaxReqs : Receive(r)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* What cookies holding `og-vid` v and sticky entry s decide.
Says(v, s) == [p |-> Hash(v), s |-> s]

ResponseConsistent ==
    \A r \in 1..MaxReqs :
        req[r].ph \in {"answered", "received"} =>
            P!ResponseConsistent(req[r].seen,
                                 Says(IF req[r].lv > 0 THEN req[r].lv ELSE req[r].ck.vid,
                                      IF req[r].ls # None THEN req[r].ls ELSE req[r].ck.s))
ConvergesAfterOne ==
    \A r \in 1..MaxReqs :
        req[r].after /\ req[r].n > 0 =>
            P!ConvergesAfterOne(req[r].vid # req[r].ck.vid, req[r].seen,
                                Says(req[r].ck.vid, req[r].ck.s))
====

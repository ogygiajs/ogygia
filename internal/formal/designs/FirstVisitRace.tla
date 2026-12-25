---- MODULE FirstVisitRace ----
\* A browser's first requests, in parallel, with no edge in front (packages/core/src/server/
\* visitor.ts: `browserId`, core's `browser:` owner and its `persist`; packages/flags/src/session.ts:
\* a chain's memo and flags' `persist`).
\*
\* One browser sends its requests (the app's step: a document, a speculation prefetch, a hole), each
\* with the cookies the browser holds as it sends, for a page that reads one of two sticky flags, s
\* or t. A request's render reads its flags (each read its step): a pure flag, hashed from `og-vid`,
\* and its page's sticky flag, which a vendor decides and `og-a` records. The browser may start
\* with no cookies (a first visit) or with the `og-vid` an earlier visit minted (a returning
\* visitor), whose `og-a` may hold an entry of s recorded when the vendor answered the other arm
\* (its weights moved since). The first read of a chain with no `og-vid` mints one; each chain
\* decides each flag once (its memo): the sticky flag from the `og-a` entry it carries, else from
\* the vendor's answer, the same for one visitor each time it is asked here. The answer
\* persists the chain's minted `og-vid`, and the whole `og-a` (the entries it carried with its own
\* decision in) when its entry changed (its step). The browser receives an answer (its step, in any
\* order) and keeps the last line of each cookie, so of two answers that each wrote `og-a`, the
\* later one's is the cookie, and the entry only the earlier one held is gone.
\*
\* Not modelled: an edge that mints `og-vid` first (it removes the race: EdgeWalk's), consent
\* (without it nothing is minted and every hashed flag reads control), the request kinds apart (each
\* is a `self` chain that may mint), `og-a`'s signing, stamps and bounds (StoredAssignment's), a
\* page that reads both sticky flags, and a page store hit (its walk's varies are noted as a
\* render's reads are).
EXTENDS Prelude, Planted

CONSTANTS MaxReqs, MaxReads

Arms == {"a", "b"}
Sticky == {"s", "t"}
None == "none"
NoEntries == [f \in Sticky |-> None]

\* The arm the pure flag hashes an `og-vid` to (ids are minted 1, 2, ...).
Hash(v) == IF v % 2 = 1 THEN "a" ELSE "b"

\* The vendor's answer for the visitor whose id is v: one arm per flag and visitor (with
\* vendor_not_per_visitor, x, whichever arm it gives this time).
Vendor(v, f, x) ==
    IF Bug("vendor_not_per_visitor") THEN x ELSE IF f = "s" THEN Hash(v) ELSE Hash(v + 1)

\* jar: the browser's cookies, its `og-vid` (0: none) and its `og-a` entries. req: each request:
\* where it is (`new`, `sent`, `answered`, `received`), the cookies it carried, whether the browser
\* had heard a response when it was sent and which ones, the sticky flag its page reads, its
\* chain's memo (the `og-vid` it minted or read, each flag's decision), its reads and what each
\* rendered, and the lines its answer persisted (wa: whether it wrote `og-a`, la: what). mints: the ids minted so far. last: the memo of
\* the chain that read last.
VARIABLES jar, req, mints, last

vars == <<jar, req, mints, last>>

P == INSTANCE FirstVisitRacePromise

Fresh == [ph |-> "new", ck |-> [vid |-> 0, a |-> NoEntries], after |-> FALSE, heard |-> {},
          f |-> "s", vid |-> 0, p |-> None, d |-> None, n |-> 0, seen |-> {},
          lv |-> 0, wa |-> FALSE, la |-> NoEntries]

Init ==
    /\ jar \in {[vid |-> 0, a |-> NoEntries], [vid |-> 1, a |-> NoEntries],
                [vid |-> 1, a |-> [NoEntries EXCEPT !["s"] = "b"]]}
    /\ req = [r \in 1..MaxReqs |-> Fresh]
    /\ mints = jar.vid
    /\ last = [vid |-> 0, f |-> "s", d |-> None]

\* The browser sends request r (in order), for a page that reads f, with the cookies it holds.
Send(r, f) ==
    /\ req[r].ph = "new"
    /\ \A q \in 1..MaxReqs : q < r => req[q].ph # "new"
    /\ LET heard == {q \in 1..MaxReqs : req[q].ph = "received"} IN
       req' = [req EXCEPT ![r].ph = "sent", ![r].ck = jar, ![r].f = f,
                          ![r].after = heard # {}, ![r].heard = heard]
    /\ UNCHANGED <<jar, mints, last>>

\* Request r's render reads its flags; the vendor answers x if it is asked.
Read(r, x) ==
    /\ req[r].ph = "sent"
    /\ req[r].n < MaxReads
    /\ LET q == req[r]
           mint == q.ck.vid = 0 /\ (q.vid = 0 \/ Bug("mint_per_read"))
           vid == IF q.ck.vid > 0 THEN q.ck.vid ELSE IF mint THEN mints + 1 ELSE q.vid
           p == IF q.p # None THEN q.p ELSE Hash(vid)
           e == q.ck.a[q.f]
           d == IF q.d # None THEN q.d
                ELSE IF e # None /\ ~Bug("entry_ignored") THEN e
                ELSE Vendor(vid, q.f, x) IN
       /\ req' = [req EXCEPT ![r].vid = vid, ![r].p = p, ![r].d = d, ![r].n = q.n + 1,
                             ![r].seen = q.seen \cup {[p |-> p, d |-> d]}]
       /\ mints' = IF mint THEN mints + 1 ELSE mints
       /\ last' = [vid |-> vid, f |-> q.f, d |-> d]
    /\ UNCHANGED jar

\* Request r's answer persists its chain's state: the `og-vid` it minted, and the whole `og-a` when
\* its entry differs from the one the request carried.
Answer(r) ==
    /\ req[r].ph = "sent"
    /\ req[r].n > 0
    /\ LET q == req[r]
           m == IF Bug("persist_from_other_chain") THEN last ELSE [vid |-> q.vid, f |-> q.f, d |-> q.d]
           es == [g \in Sticky |-> IF g = m.f THEN m.d ELSE q.ck.a[g]] IN
       req' = [req EXCEPT ![r].ph = "answered",
                          ![r].lv = IF m.vid # q.ck.vid THEN m.vid ELSE 0,
                          ![r].wa = es # q.ck.a, ![r].la = es]
    /\ UNCHANGED <<jar, mints, last>>

\* The browser receives request r's answer and keeps its cookie lines.
Receive(r) ==
    /\ req[r].ph = "answered"
    /\ req' = [req EXCEPT ![r].ph = "received"]
    /\ jar' = [vid |-> IF req[r].lv > 0 THEN req[r].lv ELSE jar.vid,
               a |-> IF req[r].wa THEN req[r].la ELSE jar.a]
    /\ UNCHANGED <<mints, last>>

App ==
    \/ \E r \in 1..MaxReqs, f \in Sticky : Send(r, f)
    \/ \E r \in 1..MaxReqs, x \in Arms : Read(r, x)
    \/ \E r \in 1..MaxReqs : Answer(r)
    \/ \E r \in 1..MaxReqs : Receive(r)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* What cookies holding `og-vid` v and `og-a` entries es decide for a page reading f; where they
\* hold no entry, the vendor decides, so the variant rendered d is what they say.
Says(v, es, f, d) == [p |-> Hash(v), d |-> IF es[f] = None THEN d ELSE es[f]]

ResponseConsistent ==
    \A r \in 1..MaxReqs :
        req[r].ph \in {"answered", "received"} =>
            P!ResponseConsistent(req[r].seen,
                                 Says(IF req[r].lv > 0 THEN req[r].lv ELSE req[r].ck.vid,
                                      IF req[r].wa THEN req[r].la ELSE req[r].ck.a,
                                      req[r].f, None))
ConvergesAfterOne ==
    \A r \in 1..MaxReqs :
        req[r].after /\ req[r].n > 0 =>
            P!ConvergesAfterOne(req[r].vid # req[r].ck.vid, req[r].seen,
                                Says(req[r].ck.vid, req[r].ck.a, req[r].f, req[r].d))
KeepsArm ==
    \A r, q \in 1..MaxReqs :
        r \in req[q].heard /\ req[r].ck.vid # 0 /\ req[q].ck.vid = req[r].ck.vid
            /\ req[q].f = req[r].f /\ req[q].n > 0 =>
            P!KeepsArm(req[r].d, req[q].d)
====

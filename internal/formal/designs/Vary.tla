---- MODULE Vary ----
\* What a render's reads note, and who owns them (packages/core/src/plugin/reads.ts: ReadSet.vary,
\* observe_reads; packages/core/src/plugin/hooks.ts: the owner registry `ogygia.handle({ vary })`
\* builds, VaryOwner.recompute, carrier and inputs; the flags owner, `flags.owner`).
\*
\* The app makes its handle (its step): `vary.cookies` and `vary.headers` list a cookie and a header
\* or not, `vary.query` lists a parameter or not, and `vary.owners` gives one flags owner, or two
\* that claim one prefix (two instances of one id), which the registry refuses with
\* `vary_owner_twice`. The flags owner recomputes its varies and carries each by one entry of `og-a`,
\* but a flag every decider of which says `request: false` (and that has no split) by the carrier
\* `same`: its value is the same for every request at one time, and no edge source carries it.
\* Requests come (each its step), with an `og-a` whose `hero` entry is one arm or the other beside an
\* unrelated entry, and a URL with the listed parameter or none. A render of a request reads (each
\* its step): the cookie, the header, the flag, the shared flag, a value a plugin notes whose owner
\* cannot recompute it, or its own URL. Each read is noted with a value or none, keyed or per-visitor, with a carrier
\* or none. The page store warms (its step): it asks the flags owner for the request inputs of an arm
\* and recomputes the flag under them.
\*
\* Not modelled: the read set's nesting (a note goes into every set around it alike), a second
\* value for one vary in one set (per-visitor `<vary> twice`), `changesAt` (Verdict's), revisions of
\* an entry (StoredAssignment's), `vary.inert` and the credential gate, and an owner's `persist`
\* (CookieCarry's) and `viewed` (View's).
EXTENDS Prelude, Planted

CONSTANTS MaxReqs

\* What a render may read: a cookie, a header, the flag, the shared flag, a value its owner cannot
\* recompute, the URL.
Kinds == {"cookie", "header", "flag", "shared", "opaque", "query"}
Arms == {"a", "b"}
Queries == {"none", "p1"}

\* listed: the request inputs `vary.cookies` and `vary.headers` list. listq: `vary.query` lists the
\* parameter. reg: the registry, `none` before the handle is made, `refused` or `made`, with how
\* many owners hold the flags prefix. fc: the edge source the flags owner gives its varies. reqs: the requests,
\* each its entries, its query, its resource and the key an edge derives from the flag's carrier.
\* last: what the last read noted, or the last warm request.
VARIABLES listed, listq, reg, fc, reqs, last

vars == <<listed, listq, reg, fc, reqs, last>>

P == INSTANCE VaryPromise

Quiet == [kind |-> "none", noted |-> FALSE, valued |-> FALSE, keyed |-> FALSE,
          recomputes |-> FALSE, listed |-> TRUE, carried |-> FALSE, qvary |-> FALSE,
          same |-> FALSE, reqread |-> FALSE, asked |-> "a", got |-> "a"]

Init ==
    /\ listed \in SUBSET {"cookie", "header"}
    /\ listq \in BOOLEAN
    /\ reg = [at |-> "none", owners |-> 0]
    /\ fc = "none"
    /\ reqs = <<>>
    /\ last = Quiet

\* The key an edge derives from the flag's carrier: one entry, or the whole cookie.
EdgeKey(c, h, o) == IF c = "whole" THEN <<h, o>> ELSE <<h>>

\* The handle is made with n owners of the flags prefix.
Wire(n) ==
    /\ reg.at = "none"
    /\ reg' = IF n = 2 /\ ~Bug("two_owners_one_vary")
              THEN [at |-> "refused", owners |-> 0]
              ELSE [at |-> "made", owners |-> n]
    /\ fc' = IF Bug("whole_cookie_key") THEN "whole" ELSE "entry"
    /\ UNCHANGED <<listed, listq, reqs, last>>

\* A request comes, its `og-a` holding `hero` = h beside another entry o, its URL query q.
Arrive(h, o, q) ==
    /\ reg.at = "made"
    /\ Len(reqs) < MaxReqs
    /\ reqs' = Append(reqs, [hero |-> h, other |-> o,
                             lq |-> listq /\ q # "none",
                             resq |-> listq /\ q # "none",
                             ek |-> EdgeKey(fc, h, o)])
    /\ UNCHANGED <<listed, listq, reg, fc, last>>

\* What a read of kind k notes for request q. A flag is the flags owner's (a vary it recomputes),
\* shared or not; the shared flag's deciders read nothing of the request.
Note(k, q) ==
    LET input == k \in {"cookie", "header"}
        owned == k \in {"flag", "shared"}
        lists == k \in listed \/ (input /\ Bug("unlisted_cookie_keyed"))
        opaque == k = "opaque"
        qv == k = "query" /\ q.lq /\ Bug("query_as_vary_private") IN
    [kind |-> "read",
     noted |-> k # "query" \/ qv,
     valued |-> IF input THEN lists ELSE k # "query" \/ qv,
     recomputes |-> IF input THEN lists ELSE owned,
     keyed |-> IF input THEN lists
               ELSE IF opaque THEN Bug("keyed_without_recompute")
               ELSE owned,
     listed |-> ~input \/ k \in listed,
     carried |-> IF input THEN lists
                 ELSE IF opaque THEN Bug("carrier_without_recompute")
                 ELSE owned,
     qvary |-> qv,
     same |-> k = "shared",
     reqread |-> k = "shared" /\ Bug("same_flag_reads_request"),
     asked |-> "a", got |-> "a"]

\* Request r's render reads kind k.
Read(r, k) ==
    /\ r <= Len(reqs)
    /\ last' = Note(k, reqs[r])
    /\ UNCHANGED <<listed, listq, reg, fc, reqs>>

\* The arm the flags owner recomputes from an `og-a` whose `hero` entry is at revision `rev`: the
\* entry when it is this build's revision, else the hashed default.
Recompute(arm, rev) == IF rev = "own" THEN arm ELSE "a"

\* The page store warms arm v: the owner's inputs for it, recomputed.
Warm(v) ==
    /\ reg.at = "made"
    /\ last' = [Quiet EXCEPT !.kind = "warm", !.asked = v,
                !.got = Recompute(v, IF Bug("inputs_drift") THEN "other" ELSE "own")]
    /\ UNCHANGED <<listed, listq, reg, fc, reqs>>

App ==
    \/ \E n \in {1, 2} : Wire(n)
    \/ \E h \in Arms, o \in Arms, q \in Queries : Arrive(h, o, q)
    \/ \E r \in 1..MaxReqs, k \in Kinds : Read(r, k)
    \/ \E v \in Arms : Warm(v)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

NotedWithValue ==
    last.noted => P!NotedWithValue(last.keyed, last.valued, last.recomputes)
OwnerUnique == P!OwnerUnique(reg.owners)
UnlistedStaysPerVisitor == P!UnlistedStaysPerVisitor(last.listed, last.valued)
CarrierOnlyWhenRecomputable == P!CarrierOnlyWhenRecomputable(last.carried, last.recomputes)
CarrierExact ==
    \A r1, r2 \in DOMAIN reqs :
        P!CarrierExact(reqs[r1].ek = reqs[r2].ek, reqs[r1].hero = reqs[r2].hero)
InputsRoundTrip == P!InputsRoundTrip(last.asked, last.got)
SameReadsNoRequest == P!SameReadsNoRequest(last.same, last.reqread)
ResourceIncludesListedQuery ==
    \A r \in DOMAIN reqs : P!ResourceIncludesListedQuery(reqs[r].resq, reqs[r].lq, last.qvary)
====

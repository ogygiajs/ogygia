---- MODULE Verdict ----
\* The cache headers core writes on an answer (packages/core/src/server/verdict.ts: VERDICT;
\* packages/core/src/hooks.ts: owned(), which every answer passes after the plugins' `response`
\* stage: Kit's, a plugin's request or page stage, a hole, a remote call, a data request, a router
\* answer, and a 304).
\*
\* One answer leaves (the app's step), set up as it is made: what it read (state an owner persisted,
\* which makes it personal; nothing; a per-visitor vary alone; a vary the same for every request
\* alone (the carrier `same`: a flag no decider of which reads the request); or a keyed vary whose
\* edge source is a cookie, a header, or none: an origin-only rule), whether its URL holds a listed query parameter
\* and whether `og-key` names that resource, what `og-key` says of the keyed vary (nothing, its
\* value and source hash on a connection whose edge proof held, another value, another source hash,
\* or its value and hash on a connection not proved: `facts.edgeProof`, mTLS), the page store's grant
\* (none, a grant, or refused), the app's own `cache-control` (none, a `max-age`, `public` with
\* one, or `private` with one), whether the proving edge reads a header of its own (Cloudflare's `og-edge-cache`, Akamai's
\* `Edge-Control`) or none (CloudFront), its response (headers that can change, immutable headers of
\* a fetched `Response`, or a 304), and whether a keyed vary's owner says its value changes soon
\* (`changesAt`), or the same vary's does. Core decides the verdict from the table, rebuilds the response when it must change
\* immutable headers, and the stages after it run. A per-visitor vary beside a listed query is in
\* (it is private whatever the edge proved); per-visitor beside a keyed vary, and state persisted
\* beside one, and a same vary beside another vary, are left out: the per-visitor read, the persisted
\* state or the other vary decides the row alone.
\*
\* Lifetimes are numbers of seconds: the app's `max-age`, the grant's `s-maxage` and its
\* `stale-if-error`, and the time left before the earliest `changesAt`.
\*
\* Not modelled: a second keyed vary (each is classified alone, and the answer takes the strictest),
\* the RFC 9213 fields and `surrogate-control` (deleted on the private rows, as `s-maxage` is), the
\* `og-vary` and `og-chain` headers (the edge contract's), the grant's tags and a cut tag budget, a
\* keyed read after public headers left (`keyed_after_public_headers`), and the answer paths one by
\* one: each passes the one `owned()`, so they differ here only in what their response is (immutable
\* or not, a 304 or not), and an answer a plugin makes outside it is the rule `rule_answer_not_owned`.
EXTENDS Integers, Prelude, Planted

\* What the answer read: state an owner persisted (and nothing keyed), nothing, a per-visitor vary
\* alone, a vary the same for every request alone, or a keyed vary whose edge source is a cookie, a
\* header, or none.
Reads == {"personal", "nokey", "perv", "same", "cookie", "header", "bare"}
Queries == {"none", "proved", "unproved"}
\* What `og-key` says of the keyed vary: nothing, its value and source hash on a proved connection,
\* another value, another source hash, or its value and hash on a connection not proved.
EdgeSays == {"none", "equal", "value", "hash", "unproven"}
Grants == {"null", "grant", "refused"}
AppSets == {"none", "maxage", "public", "private"}
\* The response: one whose headers can be changed, one whose cannot, or a 304.
Responses == {"plain", "immutable", "notmod"}

\* The reads with a keyed vary: what `og-key` says of it is told apart only for these; for the
\* rest, only whether the connection was proved.
VaryReads == {"cookie", "header", "bare"}

Inputs ==
    {x \in [key : Reads, query : Queries, edge : EdgeSays, grant : Grants, app : AppSets,
            targeted : BOOLEAN, resp : Responses, soon : BOOLEAN] :
        x.key \in VaryReads \/ x.edge \in {"equal", "unproven"}}

AppAge == 60
GrantTtl == 300
GrantSie == 600
Left == 30
Far == 100000

\* done: whether the answer left. i: what it read and was told. verdict: the headers the table
\* gave; final: the headers that left; writers: who wrote `cache-control` after the app; rebuilt:
\* whether core rebuilt the response.
VARIABLES done, i, verdict, final, writers, rebuilt

vars == <<done, i, verdict, final, writers, rebuilt>>

P == INSTANCE VerdictPromise

\* Headers: `cache-control` (its visibility, `max-age`, `s-maxage` and `stale-if-error`, -1 for
\* none), `Vary`, and the lifetime in the proving edge's own header (-1 for none).
None == [vis |-> "none", ma |-> -1, sma |-> -1, sie |-> -1]
NoStore == [vis |-> "nostore", ma |-> -1, sma |-> -1, sie |-> -1]
H(cc, vary, tgt) == [cc |-> cc, vary |-> vary, tgt |-> tgt]

Min(a, b) == IF a < b THEN a ELSE b

AppCC(x) ==
    CASE x.app = "none" -> None
      [] x.app = "maxage" -> [None EXCEPT !.ma = AppAge]
      [] x.app = "public" -> [None EXCEPT !.vis = "public", !.ma = AppAge]
      [] x.app = "private" -> [None EXCEPT !.vis = "private", !.ma = AppAge]
AppHeaders(x) == H(AppCC(x), {}, -1)

\* A keyed vary was read: one with a value its owner recomputes, or a listed query in the URL.
Keyed(x) == x.key \in VaryReads \/ x.query # "none"

\* The time left before the keyed varies change: capped only when one says so.
Cap(x) == IF Keyed(x) /\ x.soon /\ ~Bug("ttl_ignores_schedule") THEN Left ELSE Far

\* The time left before a same vary changes: the page store caps its own edge header at it (its
\* copy's `until`), and the verdict caps the grant's lifetimes.
StoreCap(x) == IF x.key = "same" /\ x.soon THEN Left ELSE Far
SameCap(x) == IF ~Bug("same_ttl_uncapped") THEN StoreCap(x) ELSE Far

\* What the table counts as keyed: a same vary is not.
CountedKeyed(x) == Keyed(x) \/ (x.key = "same" /\ Bug("same_vary_keyed"))

\* Whether the edge's key covers the keyed vary, as core checks it.
Covers(x) ==
    \/ x.key \notin VaryReads
    \/ Bug("asserted_keys")
    \/ Bug("payload_carried") /\ x.key = "cookie" /\ x.edge = "none"
    \/ Bug("grant_without_key_proof") /\ x.edge = "none"
    \/ /\ x.key # "bare"
       /\ \/ x.edge = "equal"
          \/ Bug("proof_ignores_source") /\ x.edge = "hash"
          \/ Bug("grant_without_edge_proof") /\ x.edge = "unproven"
          \/ Bug("poisoned_by_mismatch") /\ x.edge = "value"

Proved(x) ==
    /\ Covers(x)
    /\ x.query # "unproved" \/ Bug("query_grant_unproved")
    /\ x.edge # "unproven" \/ Bug("grant_without_edge_proof")

\* The private keyed row: what the browser itself sends and its key covers keeps the app's max-age,
\* and so does a same vary, which no request sets. A per-visitor read keeps it only when the app
\* itself said `private`.
BrowserCarried(x) ==
    \/ x.key \in {"nokey", "cookie", "same"}
    \/ x.key = "perv" /\ x.app = "private"
    \/ Bug("outside_input_browser_cached")
PrivateKeyed(x) ==
    LET ma == IF ~BrowserCarried(x) THEN 0
              ELSE IF x.app # "none" /\ ~Bug("app_max_age_dropped") THEN AppAge
              ELSE -1
        vary == (IF x.key = "cookie" THEN {"Cookie"} ELSE {})
                \cup (IF x.key = "header" /\ ~Bug("header_vary_unnamed") THEN {"x-h"} ELSE {})
                \cup (IF x.query # "none" /\ Bug("vary_cookie_for_query") THEN {"Cookie"} ELSE {}) IN
    IF Bug("app_cc_wins") /\ x.app = "public"
    THEN H(AppCC(x), vary, -1)
    ELSE H([None EXCEPT !.vis = "private", !.ma = ma], vary, -1)

\* The proved public row: the shared lifetime goes to the proving edge's own header when it has one.
ProvedPublic(x) ==
    LET ttl == Min(GrantTtl, Cap(x))
        sie == Min(GrantSie, Cap(x))
        ma == IF Bug("app_max_age_on_public_keyed") /\ x.app # "none" THEN AppAge ELSE 0
        vary == (IF Bug("proof_header_unvaried") THEN {} ELSE {"og-key"})
                \cup (IF Bug("vary_cookie_public") /\ x.key = "cookie" THEN {"Cookie"} ELSE {}) IN
    IF x.targeted /\ ~Bug("lifetime_untargeted")
    THEN H([None EXCEPT !.vis = "private", !.ma = ma], vary, ttl)
    ELSE H([vis |-> "public", ma |-> ma, sma |-> ttl, sie |-> sie], vary, -1)

\* An answer that read no keyed vary and was granted: the grant, the app's own winning if it set one.
Granted(x) ==
    IF x.app # "none" THEN AppHeaders(x)
    ELSE H([vis |-> "public", ma |-> -1, sma |-> Min(GrantTtl, SameCap(x)),
            sie |-> Min(GrantSie, SameCap(x))], {},
           IF x.targeted THEN Min(GrantTtl, StoreCap(x)) ELSE -1)

Table(x) ==
    CASE x.key = "personal" /\ ~(Bug("personal_kept_public") /\ x.grant = "grant") ->
             H(NoStore, {"Cookie"}, -1)
      [] x.key = "perv" /\ ~Bug("per_visitor_public") ->
             IF x.grant # "null" /\ x.app = "none" /\ ~Bug("per_visitor_seen_loosened")
             THEN H(NoStore, {}, -1) ELSE PrivateKeyed(x)
      [] ~CountedKeyed(x) /\ x.grant = "grant" -> Granted(x)
      [] ~CountedKeyed(x) /\ x.grant = "null" ->
             IF x.key = "nokey" /\ Bug("unread_marked") /\ x.app = "none"
             THEN H(NoStore, {}, -1) ELSE AppHeaders(x)
      [] ~CountedKeyed(x) -> IF x.app = "none" THEN H(NoStore, {}, -1) ELSE AppHeaders(x)
      [] CountedKeyed(x) /\ x.grant = "grant" /\ Proved(x) /\ x.app # "private" -> ProvedPublic(x)
      [] OTHER -> PrivateKeyed(x)

\* The headers the answer leaves with: the table's, unless they could not be written (immutable and
\* not rebuilt, or a 304 the verdict skipped), or a later stage writes the grant's own.
Leaves(x, v, rb) ==
    CASE (x.resp = "immutable" /\ ~rb /\ v # AppHeaders(x)) -> AppHeaders(x)
      [] x.resp = "notmod" /\ Bug("not_modified_skipped") -> AppHeaders(x)
      [] Bug("edge_after_verdict") /\ x.grant = "grant" ->
             H([vis |-> "public", ma |-> -1, sma |-> GrantTtl, sie |-> GrantSie], v.vary, v.tgt)
      [] OTHER -> v

\* Whether core writes the headers at all: every row but the one that leaves them as the app set
\* them (an answer that read no vary, with no grant, or with a grant or a refusal the app's own
\* `cache-control` wins over). A response it writes and cannot change is rebuilt, even when what it
\* writes equals what was there.
Rewrites(x) == Keyed(x) \/ x.key \in {"personal", "perv"} \/ (x.grant # "null" /\ x.app = "none")

\* The answer leaves through `owned()`. (Persist lines are written into the headers too, so a
\* personal answer always changes them.)
Answer ==
    /\ ~done
    /\ LET v == Table(i)
           rb == i.resp = "immutable" /\ Rewrites(i) /\ ~Bug("immutable_skipped") IN
       /\ done' = TRUE
       /\ verdict' = v
       /\ rebuilt' = rb
       /\ final' = Leaves(i, v, rb)
       /\ writers' = IF Bug("two_writers") /\ i.grant = "grant" THEN {"core", "plugin"} ELSE {"core"}
       /\ UNCHANGED i

\* What the answer read and was told is set as it is made; it leaves in one step.
Init ==
    /\ done = FALSE
    /\ i \in Inputs
    /\ verdict = H(None, {}, -1)
    /\ final = H(None, {}, -1)
    /\ writers = {}
    /\ rebuilt = FALSE

App == Answer

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* A shared cache may keep these headers.
Open(h) ==
    \/ h.cc.vis = "public"
    \/ h.cc.vis = "none" /\ (h.cc.ma > 0 \/ h.cc.sma > 0)
    \/ h.tgt >= 0
\* What the docs call proof: every keyed vary covered, with equal value and source hash, on a
\* proved connection, and the listed query's resource proved.
Proof(x) ==
    /\ x.key \notin VaryReads \/ (x.key # "bare" /\ x.edge = "equal")
    /\ x.query # "unproved"
    /\ x.edge # "unproven"
\* What the docs let keep the app's `max-age` on a private answer: every keyed vary from a cookie
\* or the listed query, and a per-visitor read only when the app itself said `private`.
MaxAgeAllowed(x) == x.key \notin {"header", "bare"} /\ (x.key # "perv" \/ x.app = "private")
\* The answer is keyed, not personal, and left private.
KeptPrivate == done /\ Keyed(i) /\ i.key # "personal" /\ ~Open(final)

OneWriter == P!OneWriter(writers)
NoWiden == done => P!NoWiden(Open(verdict), Open(final))
HandshakeCovers ==
    done /\ Keyed(i) => P!HandshakeCovers(Open(final), i.edge # "unproven", Proof(i))
CarrierMatchesRequest ==
    done /\ i.key \in VaryReads => P!CarrierMatchesRequest(i.edge = "value", Open(final))
PublicKeyedNotBrowserFresh ==
    done /\ Keyed(i) => P!PublicKeyedNotBrowserFresh(Open(final), final.cc.ma)
NoServePastChange ==
    done /\ (Keyed(i) \/ i.key = "same") =>
        /\ P!NoServePastChange(final.cc.sma, i.soon, Left)
        /\ P!NoServePastChange(final.cc.sie, i.soon, Left)
        /\ P!NoServePastChange(final.tgt, i.soon, Left)
VaryNamesWhatWasRead ==
    KeptPrivate =>
        P!VaryNamesWhatWasRead(final.vary,
                               (IF i.key = "cookie" THEN {"Cookie"} ELSE {})
                                   \cup (IF i.key = "header" THEN {"x-h"} ELSE {}),
                               final.cc.ma > 0,
                               MaxAgeAllowed(i))
QueryResourceProved ==
    done => P!QueryResourceProved(i.query = "unproved", Open(final))
PublicKeyedVariesOnProof ==
    done /\ Keyed(i) =>
        P!PublicKeyedVariesOnProof(Open(final), "og-key" \in final.vary, i.targeted,
                                   final.cc.vis = "private" /\ final.cc.sma < 0 /\ final.tgt >= 0)
PersonalPrivate ==
    done => P!PersonalPrivate(i.key = "personal", final.cc.vis = "nostore" /\ ~Open(final))
KeyedPrivateByDefault ==
    done /\ Keyed(i) =>
        P!KeyedPrivateByDefault(~(Proof(i) /\ i.grant = "grant"),
                                final.cc.vis = "private" \/ final.cc.vis = "nostore")
AppMaxAgeKept ==
    KeptPrivate =>
        P!AppMaxAgeKept(MaxAgeAllowed(i), i.app # "none", final.cc.ma = AppAge)
PublicNoVaryCookie == done => P!PublicNoVaryCookie(Open(final), "Cookie" \in final.vary)
ImmutableRebuilt ==
    done =>
        P!ImmutableRebuilt(verdict # AppHeaders(i) \/ i.key = "personal", i.resp = "immutable",
                           rebuilt)
UnchangedWithoutOptIn ==
    done =>
        P!UnchangedWithoutOptIn(Keyed(i) \/ i.key \in {"personal", "perv"} \/ i.grant # "null",
                                final = AppHeaders(i) /\ ~rebuilt)
PerVisitorNeverPublic ==
    done =>
        P!PerVisitorNeverPublic(i.key = "perv", Open(final),
                                final.cc.vis \in {"private", "nostore"}, final.cc.ma,
                                i.app = "private", i.grant # "null" /\ i.app = "none",
                                final.cc.vis = "nostore")
SameVaryShared ==
    done /\ i.query = "none" =>
        P!SameVaryShared(i.key = "same" /\ i.grant = "grant" /\ i.app # "private", Open(final))
====

---- MODULE StoredAssignment ----
\* The stored assignments cookie and the members catalog (packages/flags/src/stored.ts: origin's
\* read and write of `og-a`; packages/flags/src/pure.ts: the edge's `readEntry` and `decidePure`,
\* and their source-text forms; packages/flags/src/session.ts: the members load).
\*
\* Two declaring modules, A and B, declare the sticky members a and b; x is a name no module
\* declares: an assignment's (`flags.assignment` takes a name with no `:`), or a member's no module
\* declares any more. `og-a` holds no kind, so the two read alike. p is a pure flag. The visitor's
\* `og-a` starts holding b and x, signed by the first secret or forged. Each request (the app's
\* step) runs on route A or B: its module is evaluated if it has not run, then the request decides
\* its route's member and the pure flag, and, when it records (a new variant or revision for its
\* member: a forged cookie waits for a record, §9.2), writes `og-a`: signed with the current secret,
\* the entry, then the bound (oldest stamp first, ties by name; never the entry decided now). No
\* entry drops for its name being outside the catalog: an assignment's would. The edge, seeing the same
\* request, extracts the member's entry with `readEntry` and decides the pure flag with
\* `decidePure`'s source form. Between requests the secrets rotate (the old one is still listed), a
\* member's revision moves, and a week passes.
\*
\* The members load (owed) imports each declaring module and is complete when all have settled. B's
\* top level may await `catalog()` (the app's choice, at the start): reached from the load, it
\* throws at once; reached from B's own route before the load finished (route-first), it joins a
\* load that waits on B, which settles only at the load's bound: incomplete, B's wait throws, and the
\* next request loads again: a request that started a load decides under that load's outcome.
\*
\* Not modelled: age-out (`idleWeeks`, a write dropping stale stamps works like the bound), the byte
\* bound (`maxBytes`, one more count), the once-a-week restamp, `changes` and `'active'` (they read
\* the catalog as cleanup does), a forged cookie's warning, and a pure flag's program (one function
\* of the key stands for it).
EXTENDS Prelude, Planted

\* Keys: the browser keys a request may carry (the pure flag decides 2 treat, and the planted
\* source_form_drifts errs at 1). Changes: the world's changes between requests ("rotate",
\* "revise", "week"). Awaits: whether B's top level awaits `catalog()` (both, by default).
CONSTANTS Keys, Changes, Awaits

Modules == {"A", "B"}
NameOf(m) == IF m = "A" THEN "a" ELSE "b"
Declared == {NameOf(m) : m \in Modules}
PureNames == {"p"}
Names == Declared \cup PureNames \cup {"x"}
\* The order ties break in: the lower drops first.
Rank == [m \in Names |-> CASE m = "a" -> 1 [] m = "b" -> 2 [] m = "x" -> 3 [] OTHER -> 4]
Variants == {"control", "treat"}
MaxEntries == 2

Off == [on |-> FALSE, v |-> "control", r |-> 1, wk |-> 0]
Kept(v) == [on |-> TRUE, v |-> v, r |-> 1, wk |-> 0]
Start == [m \in Names |-> IF m \in {"b", "x"} THEN Kept("treat") ELSE Off]

\* gen: the current secret (the one before it is still listed). rv: each member's revision. now:
\* the week. ck: the cookie: which secret signed it (0: none, forged) and its entries. mods: each
\* declaring module: "unrun", "evaluating", "done", "threw". ld: the members load ("idle",
\* "loading", "complete", "incomplete"). mlist: the modules the load imports. settled: the modules
\* that had run when the load settled at its bound. waits: B's top level awaits `catalog()`. wt:
\* that wait: "none", "route" or "load" (waiting, reached from there), "threw". pend: a request
\* that started the members load waits on it (its session reads that load's outcome; a later
\* session loads again). last: what the last request read, decided and wrote.
VARIABLES gen, rv, now, ck, mods, ld, mlist, settled, waits, wt, pend, last

vars == <<gen, rv, now, ck, mods, ld, mlist, settled, waits, wt, pend, last>>

P == INSTANCE StoredAssignmentPromise

None == [kind |-> "none", n |-> "a", v |-> "control", used |-> FALSE, fit |-> FALSE,
         listed |-> FALSE, cleaned |-> {}, ext |-> <<>>, org |-> <<>>, pf |-> "control",
         ps |-> "control"]

Init ==
    /\ gen = 1
    /\ rv = [n \in Declared |-> 1]
    /\ now = 0
    /\ ck \in {[sig |-> s, es |-> Start] : s \in {0, 1}}
    /\ mods = [m \in Modules |-> "unrun"]
    /\ ld = "idle"
    /\ mlist = {}
    /\ settled = {}
    /\ waits \in Awaits
    /\ wt = "none"
    /\ pend = FALSE
    /\ last = None

Listed == {gen, gen - 1} \ {0}
Waits(m) == m = "B" /\ waits

\* The pure decision of key k, and the source form the edge runs.
PureOf(k) == IF k = 2 THEN "treat" ELSE "control"
SourceOf(k) == IF Bug("source_form_drifts") /\ k = 1 THEN "treat" ELSE PureOf(k)

\* The members the load lists (with members_from_transformed, the modules run so far).
Members == IF Bug("members_from_transformed") THEN {m \in Modules : mods[m] = "done"} ELSE Modules

\* The planted bugs bring back cleanup by the catalog: a write drops each entry whose name has no
\* `:` and is not in the catalog, judged against the catalog each names (cleanup_by_colon, the
\* complete one; cleanup_by_loaded, the members the process has loaded; members_from_transformed,
\* the members list of the modules run so far; cleanup_on_incomplete, an incomplete load's).
Cleans ==
    \/ Bug("cleanup_by_colon")
    \/ Bug("cleanup_by_loaded")
    \/ Bug("members_from_transformed")
    \/ Bug("cleanup_on_incomplete")
Catalog ==
    IF Bug("cleanup_by_loaded") THEN {NameOf(m) : m \in {q \in Modules : mods[q] = "done"}}
    ELSE IF ld = "incomplete" THEN {NameOf(m) : m \in settled}
    ELSE {NameOf(m) : m \in mlist}
Acts == Cleans /\ (ld = "complete" \/ (ld = "incomplete" /\ Bug("cleanup_on_incomplete")))

\* The bound over entries es, with n decided now: the oldest stamp drops first, ties by name, never
\* n (with drops_active, by name alone, n with the rest; with stamps_unbounded, no bound).
Newer(es, q, o) ==
    IF Bug("drops_active") THEN Rank[q] > Rank[o]
    ELSE es[q].wk > es[o].wk \/ (es[q].wk = es[o].wk /\ Rank[q] > Rank[o])
Bound(es, n) ==
    LET on == {m \in Names : es[m].on}
        pool == IF Bug("drops_active") THEN on ELSE on \ {n}
        room == IF Bug("drops_active") THEN MaxEntries ELSE MaxEntries - 1
        keep(o) == o \notin pool \/ Cardinality({q \in pool : Newer(es, q, o)}) < room
    IN IF Cardinality(on) <= MaxEntries \/ Bug("stamps_unbounded") THEN es
       ELSE [m \in Names |-> IF m \in on /\ ~keep(m) THEN Off ELSE es[m]]

\* A module the request's route runs (B, when it awaits the catalog, runs by RouteFirst).
Runs(r) == mods[r] = "done" \/ (mods[r] = "unrun" /\ ~Waits(r))

\* A request on route r, whose browser key is k, with vf the variant its member decides fresh.
Request(r, k, vf) ==
    /\ ld = "complete" \/ (ld = "incomplete" /\ pend)
    /\ Runs(r)
    /\ LET n == NameOf(r)
           e == ck.es[n]
           listed == ck.sig \in Listed
           reads == IF Bug("unsigned_accepted") THEN TRUE
                    ELSE IF Bug("rotation_unread") THEN ck.sig = gen
                    ELSE listed
           fit == e.on /\ e.r = rv[n]
           used == reads /\ e.on /\ (fit \/ Bug("revision_ignored"))
           v == IF used THEN e.v ELSE vf
           base == IF reads THEN ck.es ELSE [m \in Names |-> Off]
           same == base[n].on /\ base[n].v = v /\ base[n].r = rv[n]
           set == [m \in Names |->
                     IF m = n THEN (IF same THEN base[n] ELSE [on |-> TRUE, v |-> v, r |-> rv[n], wk |-> now])
                     ELSE IF m \in PureNames /\ Bug("pure_recorded")
                     THEN [on |-> TRUE, v |-> PureOf(k), r |-> 1, wk |-> now]
                     ELSE base[m]]
           writes == set # base
           cleaned == IF writes /\ Acts THEN {m \in Names \ PureNames : set[m].on /\ m \notin Catalog} ELSE {}
           ext == IF e.on /\ (e.r = rv[n] \/ Bug("entry_parse_drifts"))
                  THEN (IF Bug("stamp_in_key") THEN <<e.v, e.wk>> ELSE <<e.v>>)
                  ELSE <<>>
       IN /\ ck' = IF writes
                   THEN [sig |-> gen,
                         es |-> Bound([m \in Names |-> IF m \in cleaned THEN Off ELSE set[m]], n)]
                   ELSE ck
          /\ last' = [kind |-> "request", n |-> n, v |-> v, used |-> used, fit |-> fit,
                      listed |-> listed, cleaned |-> cleaned, ext |-> ext,
                      org |-> IF fit THEN <<e.v>> ELSE <<>>, pf |-> PureOf(k), ps |-> SourceOf(k)]
    /\ mods' = [mods EXCEPT ![r] = "done"]
    /\ pend' = FALSE
    /\ UNCHANGED <<gen, rv, now, ld, mlist, settled, waits, wt>>

\* The first request (or the next one, after an incomplete load) starts the members load, and waits
\* on it.
Load ==
    /\ ld \in {"idle", "incomplete"}
    /\ ~pend
    /\ ld' = "loading"
    /\ mlist' = Members
    /\ pend' = TRUE
    /\ UNCHANGED <<gen, rv, now, ck, mods, settled, waits, wt, last>>

\* B's own route runs it before the load has finished (once complete, the load has run B); its top
\* level awaits `catalog()`, which starts the load or joins it.
RouteFirst ==
    /\ mods["B"] = "unrun"
    /\ waits
    /\ ld # "complete"
    /\ mods' = [mods EXCEPT !["B"] = "evaluating"]
    /\ wt' = "route"
    /\ IF ld = "loading" THEN UNCHANGED <<ld, mlist>>
       ELSE /\ ld' = "loading"
            /\ mlist' = Members
    /\ UNCHANGED <<gen, rv, now, ck, settled, waits, pend, last>>

\* The world changes between requests: never while a request waits on the members load.
Rotate ==
    /\ "rotate" \in Changes
    /\ ~pend
    /\ gen = 1
    /\ gen' = 2
    /\ UNCHANGED <<rv, now, ck, mods, ld, mlist, settled, waits, wt, pend, last>>

Revise(n) ==
    /\ "revise" \in Changes
    /\ ~pend
    /\ rv[n] = 1
    /\ rv' = [rv EXCEPT ![n] = 2]
    /\ UNCHANGED <<gen, now, ck, mods, ld, mlist, settled, waits, wt, pend, last>>

Week ==
    /\ "week" \in Changes
    /\ ~pend
    /\ now = 0
    /\ now' = 1
    /\ UNCHANGED <<gen, rv, ck, mods, ld, mlist, settled, waits, wt, pend, last>>

App ==
    \/ \E r \in Modules, k \in Keys, vf \in Variants : Request(r, k, vf)
    \/ Load
    \/ RouteFirst
    \/ Rotate
    \/ \E n \in Declared : Revise(n)
    \/ Week

\* The load imports module m: it runs, in the load's own context, where a `catalog()` throws at once
\* (with catalog_waits_on_itself, it joins the load that is waiting on it).
Import(m) ==
    /\ ld = "loading"
    /\ m \in mlist
    /\ mods[m] = "unrun"
    /\ IF Waits(m)
       THEN IF Bug("catalog_waits_on_itself")
            THEN /\ mods' = [mods EXCEPT ![m] = "evaluating"]
                 /\ wt' = "load"
            ELSE /\ mods' = [mods EXCEPT ![m] = "threw"]
                 /\ wt' = "threw"
       ELSE /\ mods' = [mods EXCEPT ![m] = "done"]
            /\ UNCHANGED wt
    /\ UNCHANGED <<gen, rv, now, ck, ld, mlist, settled, waits, pend, last>>

\* Every listed module has settled: the load is complete.
Settle ==
    /\ ld = "loading"
    /\ \A m \in mlist : mods[m] \in {"done", "threw"}
    /\ ld' = "complete"
    /\ UNCHANGED <<gen, rv, now, ck, mods, mlist, settled, waits, wt, pend, last>>

\* The load's bound: a module it imports is still evaluating, so the load settles incomplete,
\* naming it, and the `catalog()` waiting there throws (with catalog_waits_route_first, there is no
\* bound).
Expire ==
    /\ ld = "loading"
    /\ \E m \in mlist : mods[m] = "evaluating"
    /\ ~Bug("catalog_waits_route_first")
    /\ ld' = "incomplete"
    /\ settled' = {m \in mlist : mods[m] = "done"}
    /\ mods' = [m \in Modules |-> IF mods[m] = "evaluating" THEN "threw" ELSE mods[m]]
    /\ wt' = IF wt \in {"route", "load"} THEN "threw" ELSE wt
    /\ UNCHANGED <<gen, rv, now, ck, mlist, waits, pend, last>>

\* What is owed: the members load settles, complete or at its bound.
Owers == {"load"}
Busy(o) == ld = "loading"
OwedBy(o) ==
    \/ o = "load" /\ \E m \in Modules : Import(m)
    \/ o = "load" /\ Settle
    \/ o = "load" /\ Expire

Asked == last.kind = "request"

Signed == Asked => P!Signed(last.used, last.listed)
RevisionOwn == Asked => P!RevisionOwn(last.used, last.fit)
Bounded == P!Bounded(Cardinality({m \in Names : ck.es[m].on}), MaxEntries)
ActiveKept == Asked => P!ActiveKept(ck.es[last.n].on, ck.es[last.n].v = last.v)
RotationReads == Asked => P!RotationReads(last.listed, last.fit, last.used)
EntryParseIsRecompute == P!EntryParseIsRecompute(last.ext, last.org)
PureSourceIsPure == P!PureSourceIsPure(last.ps, last.pf)
PureUnrecorded == \A m \in PureNames : P!PureUnrecorded(ck.es[m].on)
CleanupIndependentOfLoadOrder == P!CleanupIndependentOfLoadOrder(last.cleaned, Declared)
AssignmentKept == P!AssignmentKept(last.cleaned, Names \ (Declared \cup PureNames))
CatalogThrowsInLoad == P!CatalogThrowsInLoad(wt = "load")
CatalogNeverHangs == ~P!Settled(wt \in {"route", "load"}) ~> P!Settled(wt \in {"route", "load"})
====

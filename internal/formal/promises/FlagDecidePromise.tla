---- MODULE FlagDecidePromise ----
\* What a flag owes the requests that read it, from the flags docs (apps/docs/src/content/docs/
\* 15-flags: the decision order, reading, identity, adapters, experiments and exposures pages), with
\* no mechanism. A request chain reads a member with `flags.read`; each read answers the member's
\* variant for that chain; the answer persists what it recorded, and a view exposes what it read.
EXTENDS Prelude

\* The member's variants: control first.
Variants == {"control", "treat"}

\* "Every read walks this list in order, and the first step that produces an answer wins: ...
\* Override ... Carried value ... Schedule ... Adapters ... The flag's own rules." "A stored entry in
\* `og-a` never overrides a holdout." "A variant the flag doesn't declare is ignored, so a typo never
\* invents a bucket."
Declared(v) == v \in Variants
Chain(override, carried, open, vendor, stored, held, floor) ==
    IF Declared(override) THEN override
    ELSE IF Declared(carried) THEN carried
    ELSE IF ~open THEN "control"
    ELSE IF Declared(vendor) THEN vendor
    ELSE IF Declared(stored) /\ ~held THEN stored
    ELSE floor
FirstAnswerWins(decided, got, chain) == decided => got = chain
DeclaredOnly(decided, got) == decided => Declared(got)

\* "ensuring the same visitor lands in the same bucket across every request and every server
\* instance." Two chains of one visitor that the floor split, under one declaration, answer alike.
Sticky(both_split, same, a, b) == (both_split /\ same) => a = b

\* "Visitors without a browser id receive the control variant for every hashed flag, with
\* `by: 'no-identity'`."
NoIdNoSplit(nobody, got) == nobody => got = "control"

\* "Each flag is decided once per request ... The first read makes the decision and every subsequent
\* read returns that cached result."
DecidesOnce(read, got, first) == read => got = first

\* "Reads in one tick share one call per adapter", and "Once that budget is exhausted, no further
\* remote adapters are queried for that request." A chain asks its vendor at most once, and not at
\* all once the budget is spent.
AskedOnce(asks, spent) == asks <= IF spent THEN 0 ELSE 1

\* "A local adapter has no I/O: it is never skipped by the budget". With the budget spent, a stored
\* entry still answers where nothing above it did.
LocalNeverSkipped(answers, got, entry) == answers => got = entry

\* "An adapter that times out or throws gives no answer, and the read goes on down the order; an
\* answer that lands after its timeout is dropped." A vendor that failed keeps no answer.
FallsBack(failed, kept) == failed => kept = "none"

\* "Every read therefore records the flag under a composite name combining the instance and flag
\* names ... When a flag's value can be recomputed from the next incoming request before rendering
\* starts, the read records that value as well ... When the value cannot be recomputed ahead of time
\* (for example, a QA override)". Every read notes the vary, with a value exactly when the decision
\* is recomputable.
NotedWithValue(reads, noted, valued, recomputable) ==
    /\ noted = reads
    /\ valued = IF recomputable THEN reads ELSE 0

\* "`og-a` is written once, at the answer, from what the answer read: an assignment is recorded, a
\* visitor kept out is not." The stored entry changes only as the answer persists, and holds what
\* the chain decided exactly when the decision records.
PersistedAtAnswer(outside, wrote, records, got) ==
    /\ ~outside
    /\ wrote = IF records THEN got ELSE "none"

\* "Each view emits one exposure per flag read once the request finishes, carrying the exact variant
\* returned to the render." Nothing is sent before the view; then one, of the variant read, when the
\* view counts it.
SentOnce(counted, sent, variant, got) ==
    /\ sent = IF counted THEN 1 ELSE 0
    /\ counted => variant = got

\* "A visitor outside a member's lanes reads its control, whatever members the process has loaded."
LaneIndependentOfLoadOrder(outside, by_floor, got) == (outside /\ by_floor) => got = "control"

\* "Holdouts take precedence over stored `og-a` entries. Only a QA override, a federation-carried
\* value, or a vendor adapter can assign a treatment to a held visitor."
HoldoutWins(held, above, got) == (held /\ ~above) => got = "control"

\* "Outside its schedule a member reads its control, stored entries included."
ScheduleWins(outside, above, got) == (outside /\ ~above) => got = "control"

\* "A read never rejects": a read that waits on a vendor is decided.
Decided(waiting) == ~waiting
====

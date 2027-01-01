---- MODULE FlagDecidePromise ----
\* What a flag owes the requests that read it, from the flags docs (apps/docs/src/content/docs/
\* 15-flags: the decision order, reading, identity, adapters, experiments and exposures pages), with
\* no mechanism. A request chain reads a member with `flags.read`; each read answers the member's
\* variant for that chain; the answer persists what it recorded, and a view exposes what it read.
EXTENDS Prelude

\* The member's variants: control first.
Variants == {"control", "treat"}

\* "Each read goes down this list, and the first step that answers wins: an override, a carried
\* value, the schedule, each adapter that handles the flag in the order you list them, then the
\* flag's own rules." "A
\* stored entry never answers for a held visitor." "A variant the flag doesn't declare is ignored,
\* so a typo never invents a bucket."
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

\* "The same visitor lands in the same bucket on every request and every server." Two chains of one
\* visitor that the floor split, under one declaration, answer alike.
Sticky(both_split, same, a, b) == (both_split /\ same) => a = b

\* "A visitor with no browser id gets the control of every hashed flag, with `by: 'no-identity'`."
NoIdNoSplit(nobody, got) == nobody => got = "control"

\* "A flag is decided once for the request ... The first read decides, and every later read returns
\* the same answer."
DecidesOnce(read, got, first) == read => got = first

\* "Reads in one tick share one call per adapter", and "Once the budget is spent, no remote adapter
\* is asked again in that request." A chain asks its vendor at most once, and not at all once the
\* budget is spent.
AskedOnce(asks, spent) == asks <= IF spent THEN 0 ELSE 1

\* "A local adapter has no I/O: it is never skipped by the budget". With the budget spent, a stored
\* entry still answers where nothing above it did.
LocalNeverSkipped(answers, got, entry) == answers => got = entry

\* "An adapter that times out or throws gives no answer, and the read goes on down the order; an
\* answer that lands after its timeout is dropped." A vendor that failed keeps no answer.
FallsBack(failed, kept) == failed => kept = "none"

\* "So every read records the flag under a name made from the instance and the flag ... When the
\* value can be worked out again from the next request before rendering, the read records the value
\* too ... When it can't, like a QA override". Every read notes
\* the vary, with a value exactly when the decision is recomputable.
NotedWithValue(reads, noted, valued, recomputable) ==
    /\ noted = reads
    /\ valued = IF recomputable THEN reads ELSE 0

\* "`og-a` is written once, at the answer, from what the answer read: an assignment is recorded, a
\* visitor kept out is not." The stored entry changes only as the answer persists, and holds what
\* the chain decided exactly when the decision records.
PersistedAtAnswer(outside, wrote, records, got) ==
    /\ ~outside
    /\ wrote = IF records THEN got ELSE "none"

\* "A view sends one exposure per flag it read, once its request ends, with the variant the read
\* returned." Nothing is sent before the view; then one, of the variant read, when the view counts it.
SentOnce(counted, sent, variant, got) ==
    /\ sent = IF counted THEN 1 ELSE 0
    /\ counted => variant = got

\* "A visitor outside a member's lanes reads its control, whatever members the process has loaded."
LaneIndependentOfLoadOrder(outside, by_floor, got) == (outside /\ by_floor) => got = "control"

\* "A holdout wins over a stored entry. Only an override, a carried value or a vendor's answer can
\* give a held visitor a treatment."
HoldoutWins(held, above, got) == (held /\ ~above) => got = "control"

\* "Outside its schedule a member reads its control, stored entries included."
ScheduleWins(outside, above, got) == (outside /\ ~above) => got = "control"

\* "A read never rejects": a read that waits on a vendor is decided.
Decided(waiting) == ~waiting
====

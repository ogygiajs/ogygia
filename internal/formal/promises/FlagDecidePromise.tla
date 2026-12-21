---- MODULE FlagDecidePromise ----
\* What a flag owes the requests that read it, from the flags docs (apps/docs/src/content/docs/
\* 15-flags: the decision order, reading, identity, adapters, experiments and exposures pages), with
\* no mechanism. A request chain reads a member with `flags.read`; each read answers the member's
\* variant for that chain; the answer persists what it recorded, and a view exposes what it read.
EXTENDS Prelude

\* The member's variants: control first.
Variants == {"control", "treat"}

\* "Each read decides in this order, and the first answer wins: an override, a carried value, the
\* schedule, each adapter that handles the flag in the order you list them, then the floor." "A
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

\* "A visitor with no id reads the control of every hashed member, `by: 'no-identity'`."
NoIdNoSplit(nobody, got) == nobody => got = "control"

\* "A member decides once per chain: the first read decides, and every later read returns it."
DecidesOnce(read, got, first) == read => got = first

\* "Reads in one tick share one call per adapter", and "once the budget is spent, no remote adapter
\* is asked again in that chain." A chain asks its vendor at most once, and not at all once the budget
\* is spent.
AskedOnce(asks, spent) == asks <= IF spent THEN 0 ELSE 1

\* "A local adapter has no I/O: it is never skipped by the budget". With the budget spent, a stored
\* entry still answers where nothing above it did.
LocalNeverSkipped(answers, got, entry) == answers => got = entry

\* "An adapter that times out or throws gives no answer, and the read goes on down the order; an
\* answer that lands after its timeout is dropped." A vendor that failed keeps no answer.
FallsBack(failed, kept) == failed => kept = "none"

\* "Each read notes the member's vary into the render's read set: with its value when it can be
\* recomputed before a render, as a per-visitor read when it cannot (an override)." Every read notes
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

\* "A view sends one exposure per member it read, once its request ends, with the variant the read
\* answered." Nothing is sent before the view; then one, of the variant read, when the view counts it.
SentOnce(counted, sent, variant, got) ==
    /\ sent = IF counted THEN 1 ELSE 0
    /\ counted => variant = got

\* "A visitor outside a member's lanes reads its control, whatever members the process has loaded."
LaneIndependentOfLoadOrder(outside, by_floor, got) == (outside /\ by_floor) => got = "control"

\* "A holdout wins over a stored entry: no path but an override, a carried value or a vendor's
\* answer gives a held visitor a treatment."
HoldoutWins(held, above, got) == (held /\ ~above) => got = "control"

\* "Outside its schedule a member reads its control, stored entries included."
ScheduleWins(outside, above, got) == (outside /\ ~above) => got = "control"

\* "A read never rejects": a read that waits on a vendor is decided.
Decided(waiting) == ~waiting
====

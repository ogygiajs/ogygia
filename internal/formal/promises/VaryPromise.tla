---- MODULE VaryPromise ----
\* What a render's reads owe every cache that keys on them, from the core docs' request model page
\* (`18-core`), the flags docs (`15-flags`, its caching page) and the JSDoc of
\* packages/core/src/plugin/reads.ts and hooks.ts (`ReadSet.vary`, `VaryOwner`), with no mechanism.
\* A vary is an input a render read: a name, a value or none, and an owner. Keyed, a cache may share
\* the render among requests whose recomputed values are equal; otherwise it is per-visitor.
EXTENDS Prelude

\* "That is a keyed vary: it was recorded with a value and its owner can recompute that value for any
\* request. Every other vary is per-visitor." A vary noted is keyed exactly when it has a value and
\* an owner that recomputes.
NotedWithValue(keyed, valued, recomputes) == keyed <=> (valued /\ recomputes)

\* "Two owners that claim one vary are refused with `vary_owner_twice` when the handle is made."
\* A handle that serves requests has at most one owner for each vary.
OwnerUnique(owners) == owners <= 1

\* "A cookie or header that `vary.cookies` or `vary.headers` does not list varies per visitor, as
\* before." A read of one no owner lists is noted with no value.
UnlistedStaysPerVisitor(listed, valued) == ~listed => ~valued

\* "A carrier is given only for a vary its owner can recompute." A vary its owner cannot recompute
\* is listed bare: no cache keys on it.
CarrierOnlyWhenRecomputable(carried, recomputes) == carried => recomputes

\* "Each edge source yields that vary's value alone." A cache keying on a vary's carrier tells two
\* requests apart exactly when that vary's values differ.
CarrierExact(same_key, same_value) == same_key <=> same_value

\* "A carrier `same` says the vary's value is the same for every request at one time." A vary
\* carried that way was worked out without reading the request.
SameReadsNoRequest(same, read_request) == same => ~read_request

\* "`recompute` under the request inputs `inputs(name, value)` gives `value` back." A warm request
\* the page store builds from an owner's inputs recomputes to the value it was built for.
InputsRoundTrip(asked, got) == got = asked

\* "Listing parameters in `vary.query` (such as `page`) includes them in the cache resource address
\* itself, so reading them does not record a vary." The resource holds the query exactly when it is
\* listed and present, and reading it notes no vary.
ResourceIncludesListedQuery(in_resource, listed_present, noted) ==
    (in_resource <=> listed_present) /\ ~noted
====

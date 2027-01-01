---- MODULE VaryTreePromise ----
\* What core's vary store owes the requests that walk it and the stores that open it, from the
\* JSDoc of packages/core/src/server/vary-store.ts and vary-types.ts, with no mechanism. A request
\* walks a resource's varies and is served a stored leaf, the answer of the flight it joined, or
\* its own render; a ticket's commit writes the nodes and the leaf behind a fence; an evict takes
\* the resource out.
EXTENDS Prelude

\* "Walk resource's varies for request (recomputing through owners), then hit, join or open." A
\* request is only ever served a copy rendered for its own values.
NeverWrongLeaf(served, own) == served => own

\* "a resource is the same across builds" and a key holds its kind, host and id whole: a hit is of
\* the request's own resource.
LeafOwnsResource(served, ours) == served => ours

\* "Walk resource's varies for request (recomputing through owners), then hit, join or open." A
\* request joins only the flight of its own walk.
JoinsItsWalk(other) == ~other

\* "A joiner of the flight walks the outcome's entries before reading the store." One render per
\* value vector in a flight, even when a read misses a completed put.
OnceUnderLag(again) == ~again

\* "a render replaces only a leaf written before it began, and of renders that began before a leaf
\* was written none replaces it"
Once(twice) == ~twice

\* "so a stream that closes whole after an expiry replaces the expired leaf" A whole render that
\* began after a leaf was written is never refused by it.
ExpiredReplaced(refused) == ~refused

\* "every ticket of a key passes the one cap" Without an atomic compare, the overlapping writes of
\* one value vector by tickets capped under one walk are no more than the cap lets run.
WritesBounded(writes, cap) == writes <= cap

\* "Nodes are write-once and leaves are keyed by every value" ... "Write failed cleanly ... and
\* definitely did not land ... Logs a warning without re-evicting" A commit writes no entry over a
\* valid one of another kind, and evicts only when a put of its own may have landed.
NoCascade(cascaded) == ~cascaded

\* "Writes nothing when an evict reached its resource since the ticket was made" A request that
\* came after an evict answered is never served a copy rendered before it; once nothing is out,
\* no copy rendered before it is kept, at origin or at an edge.
NoGraftAfterClear(old_served, old_kept, quiet) == ~old_served /\ (quiet => ~old_kept)

\* "then (after the puts resolve) records them as the flight's answer" No joiner is served an
\* outcome before its puts resolved.
SettledAfterPuts(early) == ~early

\* "The stored copy is keyed on every vary read across the entire render, including reads inside
\* deferred chunks."
StreamedLeafHasAllReads(missing) == ~missing

\* "Joiners are released when the headers leave" No joiner waits on a flight whose opener's
\* headers left.
NoJoinerWaits(waits) == ~waits

\* "the count's record is gone once they end" At most the cap's renders of one key run, and the
\* count is the renders running.
RendersBounded(count, running, cap) == count = running /\ running <= cap

\* "A left stream is a cut render and is never stored"
CutNeverKept(kept) == ~kept

\* "a commit issues no backend call once its task has ended"
CommitFenced(late) == ~late

\* "If a commit finishes without proving that a fresh copy was stored (due to a timeout or backend
\* error), the server warns"
UnprovedSaid(unsaid) == ~unsaid

\* "valid checks now < expires on every read, on every backend" and "every freshness age counts
\* from it": no copy is served at or past its read plus the store's ttl.
WithinTtl(served, at, read, ttl) == served => at < read + ttl

\* "a joiner let go by step 3 opens a ticket that already reads the new mark and stamp"
LetGoFresh(old) == ~old

\* "a request that misses, renders and stores is followed by hits" Once nothing is out, a leaf a
\* commit stored is still in the backend, unless a later put wrote its key, it expired, a deploy
\* passed, or an evict reached it that began before its ticket was made: no evict or commit takes
\* out a page rendered after it.
Stored(stored, holds) == stored => holds

\* "a request that misses, renders and stores is followed by hits" A whole render of a value
\* vector that its store may keep comes to be reachable by the walk, unless something took it out
\* since (an evict, a deploy, its expiry) or its commit was refused for a reason.
Rendered(rendered, reachable, excused) == rendered
Hits(rendered, reachable, excused) == reachable \/ excused
====

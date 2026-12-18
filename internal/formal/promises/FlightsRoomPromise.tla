---- MODULE FlightsRoomPromise ----
\* What a flights owes its callers across its keys, in the room its kept answers share, from
\* packages/machine/README.md and the JSDoc of packages/machine/src/flights.ts, with no mechanism.
EXTENDS Prelude

\* "`max` caps the total `weigh` of what is kept".
WithinMax(total, max) == total <= max

\* get(): "Joins, gives the kept answer, or starts a flight": a caller that joined a flight hears
\* it once the flight's work ends.
Heard(waiting) == ~waiting

\* weigh: "An answer heavier than `max`, or with a weight below 0 or not a number, is not kept."
\* That it lets no other answer go either is a code fact (`_land` checks the weight before it
\* keeps anything).
NotKept(nothing_changed) == nothing_changed

\* "past it, the expired go first, then the least recently used."
ExpiredFirst(went_for_room, expired_left) == went_for_room => ~expired_left

\* The same line / README: "the least recently used go first." That an answer kept beside a
\* flight out is not one that could go is the line below.
LeastRecentFirst(gone_at, stays_at) == \A p \in stays_at : gone_at < p

\* "`fresh` starts a new flight even when an answer is kept; the kept one stays (and `peek` shows
\* it) until the new one lands".
KeptStays(stays) == stays

\* keep: "How long an answer stays, in ms": a get never answers with one past its time.
InTime(in_time) == in_time
====

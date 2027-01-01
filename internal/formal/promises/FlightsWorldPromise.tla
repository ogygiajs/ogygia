---- MODULE FlightsWorldPromise ----
\* What a flights made in a `world` owes its callers, from the JSDoc of
\* packages/machine/src/flights.ts and packages/machine/README.md, with no mechanism.
EXTENDS Prelude

\* get(): "STALE when it was dropped or this caller left": a caller still waiting waits on a
\* flight still out (README: "A wait never hangs").
WaitsOnAFlight(waiting, out) == waiting => out

\* get(): "Joins, gives the kept answer, or starts a flight": a caller that joined a flight hears
\* it once the flight's work ends.
Heard(waiting) == ~waiting

\* "an answer whose world moved while it was out is `STALE` for every caller that joined it, and
\* never kept."
MovedIsStale(heard, kept) == heard \subseteq {"stale"} /\ ~kept

\* "A move of it is a `drop` of what the move touches" / "`touches` says which keys an answer was
\* made from": a kept answer made from a key that moved goes.
Dropped(touched, gone) == touched => gone

\* "a move of other keys leaves it be, and a flight with nothing kept yet goes on, judged by its
\* answer when it lands."
LeftBe(untouched, stays) == untouched => stays
====

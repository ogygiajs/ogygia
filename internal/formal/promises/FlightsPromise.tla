---- MODULE FlightsPromise ----
\* What a flights owes its callers, from packages/machine/README.md and the JSDoc of
\* packages/machine/src/flights.ts, with no mechanism.
EXTENDS Prelude

\* "Keyed async work that callers share: one flight per key at a time." / README: "One in-flight
\* job per key, shared by every caller."
OneFlight(out) == Cardinality(out) <= 1

\* "its answer kept as long as you say, and never a failure." / "A failure is never kept." /
\* drop(): "nothing they answer is kept."
KeptIsAnAnswer(kept, landed) == kept => landed = "ok"

\* get(): "STALE when it was dropped or this caller left": a caller still waiting waits on a
\* flight still out (README: "A wait never hangs").
WaitsOnAFlight(waiting, landed) == waiting => landed = "out"

\* get(): "Joins, gives the kept answer, or starts a flight": a caller that joined a flight hears
\* it once the flight's work ends, whoever started it.
Heard(waiting) == ~waiting

\* "`fresh` revalidates. It starts a new flight beside the kept answer ... A flight already out is
\* ended" / GetOptions.fresh: "Start a new flight even when an answer is kept": a fresh get waits on
\* a flight its own get started.
FreshRuns(waits, started_by_it) == waits /\ started_by_it

\* "`fresh` revalidates. It starts a new flight beside the kept answer, which stays (and `peek`
\* shows it) until the new one lands, and stays when the new one fails or is not kept."
KeptStays(kept) == kept

\* flights(): "A failure (after the tries its `retry` policy gives, inside the one flight) fails
\* every caller that joined it" / `retry`: "How a failed run is tried again, inside one flight,
\* before it fails": a flight fails with its last try, never sooner.
FailsAfterLastTry(tried, attempts) == tried = attempts

\* `retry`: "its tries, the waits between them" / flights(): "ending the flight (a drop, the last
\* caller gone, a fresh flight in its place) closes that scope, which aborts the work": a flight
\* ended in a wait between its tries runs no try after it.
EndedTriesNoMore(no_try) == no_try

\* "A failure is never kept. Every caller of a failed flight gets the failure."
GetsTheFailure(heard) == heard = "failed"

\* "A flight is at the highest priority of the callers that joined it: a join with a higher one
\* raises it, a lower one never lowers it, and a caller that leaves does not take its raise back."
NeverLowered(before, after) == after >= before

\* The same line: a flight is at least at the priority of each caller that joined it.
AtTheHighest(priority, asked) == priority >= asked

\* "The last caller out stops the work ... the flight's own signal aborts only when every caller
\* has left": a flight out has a caller.
OutHasACaller(out, callers) == out => callers # {}

\* "A caller with no signal holds it until it lands." / "A caller with no signal holds the flight
\* until it lands": no caller leaving aborts a flight such a caller waits on.
Holds(aborted) == ~aborted

\* `deadline`: "The most time all the tries may take, in ms from the first: a try still out then is
\* aborted, and none starts after it." / under_policy: "or a `TimeoutError` (`out_of_time`) once
\* the deadline passes" / flights(): "A failure (after the tries its `retry` policy gives, inside
\* the one flight) fails every caller that joined it": every caller gets the timeout.
GetsTheTimeout(heard) == heard = "timedout"

\* `deadline`: "a try still out then is aborted, and none starts after it."
NoneStartsAfter(no_try) == no_try

\* onRaise: "`raised` is called with the new priority each time a caller raises it, while this try
\* is out": the try out hears a raise.
HearsRaise(heard) == heard

\* The same line: "while this try is out (under a `retry` policy, the next try starts with no
\* listeners)": a raise is heard by the try out alone, never by a try before it. That
\* none hears it in the wait between tries, when no try is out, is a reading of this quote, not the
\* quote: the code's next try does start at the raised priority (it reads `flight.priority` as it starts), and the quote
\* promises raises only while a try is out.
OnlyTheTryOut(the_try_out) == the_try_out
====

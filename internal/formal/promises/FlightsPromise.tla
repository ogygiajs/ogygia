---- MODULE FlightsPromise ----
\* What a flights owes its callers, from packages/machine/README.md and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* "Keyed async work that callers share: one flight per key at a time." / AGENTS.md: "One in-flight
\* job per key, shared by every caller."
OneFlight(out) == Cardinality(out) <= 1

\* "its answer kept as long as you say, and never a failure." / "A failure is never kept." /
\* drop(): "nothing they answer is kept."
KeptIsAnAnswer(kept, landed) == kept => landed = "ok"

\* get(): "STALE when it was dropped or this caller left": a caller still waiting waits on a
\* flight still out (AGENTS.md: "A wait never hangs").
WaitsOnAFlight(waiting, landed) == waiting => landed = "out"

\* get(): "Joins, gives the kept answer, or starts a flight": a caller that joined a flight hears
\* it once the flight's work ends, whoever started it.
Heard(waiting) == ~waiting

\* "The last caller out stops the work ... the flight's own signal aborts only when every caller
\* has left": a flight out has a caller.
OutHasACaller(out, callers) == out => callers # {}
====

---- MODULE Flights ----
\* One key of a flights, its callers and its flights (packages/machine/src/flights.ts: get, drop,
\* the last caller out). A get gives the kept answer, joins the flight out, or starts one. A flight
\* lands with an answer or a failure; its work may also land after it was dropped or aborted (work
\* that ignores its signal). Keys are apart, so one key shows every rule.
EXTENDS Prelude, Planted

CONSTANTS Callers, MaxFlights

Flights == 1..MaxFlights

VARIABLES entry, kept_from, flight, landed, late, caller, joined

vars == <<entry, kept_from, flight, landed, late, caller, joined>>

P == INSTANCE FlightsPromise

Started == {f \in Flights : landed[f] # "unborn"}
Waiting(f) == {c \in Callers : caller[c] = "waiting" /\ joined[c] = f}

Init ==
    /\ entry = "none"
    /\ kept_from = 0
    /\ flight = 0
    /\ landed = [f \in Flights |-> "unborn"]
    /\ late = {}
    /\ caller = [c \in Callers |-> "idle"]
    /\ joined = [c \in Callers |-> 0]

Gets(c) ==
    /\ caller[c] = "idle"
    /\ CASE entry = "kept" ->
              /\ caller' = [caller EXCEPT ![c] = "answered"]
              /\ joined' = [joined EXCEPT ![c] = kept_from]
              /\ UNCHANGED <<entry, kept_from, flight, landed>>
         [] entry = "flying" /\ ~Bug("no_join") ->
              /\ caller' = [caller EXCEPT ![c] = "waiting"]
              /\ joined' = [joined EXCEPT ![c] = flight]
              /\ UNCHANGED <<entry, kept_from, flight, landed>>
         [] OTHER ->
              LET f == Cardinality(Started) + 1 IN
              /\ f \in Flights
              /\ landed' = [landed EXCEPT ![f] = "out"]
              /\ flight' = f
              /\ entry' = "flying"
              /\ caller' = [caller EXCEPT ![c] = "waiting"]
              /\ joined' = [joined EXCEPT ![c] = f]
              /\ UNCHANGED kept_from
    /\ UNCHANGED late

\* Flight f lands: its callers hear it; an answer may be kept (`keep`), a failure never is.
Lands(f, outcome, keep) ==
    /\ landed[f] = "out"
    /\ ~(Bug("shared_never_lands") /\ Cardinality(Waiting(f)) > 1)
    /\ landed' = [landed EXCEPT ![f] = outcome]
    /\ caller' = [c \in Callers |->
           IF c \in Waiting(f) THEN (IF outcome = "ok" THEN "answered" ELSE "failed") ELSE caller[c]]
    /\ IF f = flight
       THEN /\ flight' = 0
            /\ IF (outcome = "ok" /\ keep) \/ (outcome = "failed" /\ Bug("keep_failure"))
               THEN entry' = "kept" /\ kept_from' = f
               ELSE entry' = "none" /\ UNCHANGED kept_from
       ELSE UNCHANGED <<flight, entry, kept_from>>
    /\ UNCHANGED <<late, joined>>

\* The work of a flight that was dropped or aborted lands anyway: nobody hears it, nothing is kept.
LandsLate(f) ==
    /\ landed[f] \in {"dropped", "aborted"} /\ f \notin late
    /\ late' = late \cup {f}
    /\ IF Bug("late_kept") /\ entry = "none"
       THEN entry' = "kept" /\ kept_from' = f
       ELSE UNCHANGED <<entry, kept_from>>
    /\ UNCHANGED <<flight, landed, caller, joined>>

\* drop(key): the flight out ends, its callers get STALE; a kept answer goes.
Drops ==
    /\ entry # "none"
    /\ IF entry = "flying"
       THEN /\ landed' = [landed EXCEPT ![flight] = "dropped"]
            /\ caller' = IF Bug("drop_forgets_callers") THEN caller
                         ELSE [c \in Callers |-> IF c \in Waiting(flight) THEN "stale" ELSE caller[c]]
       ELSE UNCHANGED <<landed, caller>>
    /\ entry' = "none"
    /\ flight' = 0
    /\ UNCHANGED <<kept_from, late, joined>>

\* A caller's signal aborts: it gets STALE at once; the last one out stops the work.
Leaves(c) ==
    /\ caller[c] = "waiting"
    /\ caller' = [caller EXCEPT ![c] = "stale"]
    /\ LET f == joined[c] IN
       IF Waiting(f) = {c} /\ ~Bug("leave_keeps_flight")
       THEN /\ landed' = [landed EXCEPT ![f] = "aborted"]
            /\ IF f = flight THEN entry' = "none" /\ flight' = 0 ELSE UNCHANGED <<entry, flight>>
       ELSE UNCHANGED <<landed, entry, flight>>
    /\ UNCHANGED <<kept_from, late, joined>>

\* A kept answer's time is up.
Expires ==
    /\ entry = "kept"
    /\ entry' = "none"
    /\ UNCHANGED <<kept_from, flight, landed, late, caller, joined>>

\* A caller that heard its answer asks again.
AsksAgain(c) ==
    /\ caller[c] \in {"answered", "failed", "stale"}
    /\ caller' = [caller EXCEPT ![c] = "idle"]
    /\ UNCHANGED <<entry, kept_from, flight, landed, late, joined>>

\* No flight is out and no caller waits: nothing is left to run until a caller asks again (a run
\* has at most MaxFlights flights, so it ends once they are all used).
Rests ==
    /\ \A f \in Flights : landed[f] # "out"
    /\ \A c \in Callers : caller[c] # "waiting"
    /\ UNCHANGED vars

\* What the design owes: a flight's work, which the code waits on, ends (with an answer or a
\* failure). Work that never ends holds its callers for ever, in any code.
Owed == \E f \in Flights, outcome \in {"ok", "failed"}, keep \in BOOLEAN : Lands(f, outcome, keep)

Next ==
    \/ \E c \in Callers : Gets(c)
    \/ Owed
    \/ \E f \in Flights : LandsLate(f)
    \/ Drops
    \/ \E c \in Callers : Leaves(c)
    \/ Expires
    \/ \E c \in Callers : AsksAgain(c)
    \/ Rests

Spec == Init /\ [][Next]_vars /\ WF_vars(Owed)

OneFlight == P!OneFlight({f \in Flights : landed[f] = "out"})
KeptIsAnAnswer == entry = "kept" => P!KeptIsAnAnswer(TRUE, landed[kept_from])
NoCallerHangs == \A c \in Callers :
    caller[c] = "waiting" => P!WaitsOnAFlight(TRUE, landed[joined[c]])
LastOutStops == \A f \in Flights : P!OutHasACaller(landed[f] = "out", Waiting(f))
CallerHears == \A c \in Callers : (caller[c] = "waiting") ~> P!Heard(caller[c] = "waiting")
====

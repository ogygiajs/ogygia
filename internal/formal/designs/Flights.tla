---- MODULE Flights ----
\* One key of a flights, its callers and its flights (packages/machine/src/flights.ts: get, drop,
\* the last caller out; packages/machine/src/flight.ts: a flight's priority and its tries). A get
\* gives the kept answer, joins the flight out, or starts one; a fresh get starts one even then, and
\* ends the flight out. A flight's try fails and is tried again inside the flight while its retry
\* policy gives tries, after a wait (a timer) in which no try is out; ending the flight in that wait
\* cancels the timer, and no try runs after it. The flight lands with an answer, or with the failure
\* of its last try, or with the timeout once its policy's deadline passes (the deadline's timer
\* fires, or a try fails whose wait would end past it). Its work may also land after it was
\* dropped, replaced, aborted or out of time (work that ignores its signal). A caller asks at a
\* priority, with a signal or with none (it holds the flight until it lands), and the flight out is
\* at the highest of those that joined it; each try of it hears a raise made while that try is out
\* (`onRaise`). Keys are apart, so one key shows every rule; what keys share (`max`, `weigh`, a
\* `world`) is FlightsRoom.
EXTENDS Prelude, Planted

CONSTANTS Callers, MaxFlights, Attempts

Flights == 1..MaxFlights
Priorities == {0, 1}

VARIABLES held, kept_from, flight, landed, late, caller, joined, tries, prio, ask, how, between, waits,
          sig, heard

vars == <<held, kept_from, flight, landed, late, caller, joined, tries, prio, ask, how, between, waits,
          sig, heard>>

P == INSTANCE FlightsPromise

Started == {f \in Flights : landed[f] # "unborn"}
Waiting(f) == {c \in Callers : caller[c] = "waiting" /\ joined[c] = f}
Max(a, b) == IF a >= b THEN a ELSE b

\* A caller's priority and its signal count while it waits; a get's freshness, in the step it is
\* made.
Asks == /\ ask' = [c \in Callers |-> IF caller'[c] = "waiting" THEN ask[c] ELSE 0]
        /\ sig' = [c \in Callers |-> IF caller'[c] = "waiting" THEN sig[c] ELSE TRUE]
Plain == how' = [c \in Callers |-> "plain"]

\* The tries of the flight out that heard a raise from `before` to `after` (`out`: a try is out).
Hears(before, after, out) ==
    IF after <= before THEN heard
    ELSE IF out
         THEN IF Bug("raise_unheard") THEN heard
              ELSE IF Bug("listeners_kept") THEN heard \cup 1..tries
              ELSE heard \cup {tries}
    ELSE IF Bug("wait_raise_heard") THEN heard \cup {tries}
    ELSE heard

Init ==
    /\ held = FALSE
    /\ kept_from = 0
    /\ flight = 0
    /\ landed = [f \in Flights |-> "unborn"]
    /\ late = {}
    /\ caller = [c \in Callers |-> "idle"]
    /\ joined = [c \in Callers |-> 0]
    /\ tries = 0
    /\ prio = 0
    /\ ask = [c \in Callers |-> 0]
    /\ how = [c \in Callers |-> "plain"]
    /\ between = {}
    /\ waits = {}
    /\ sig = [c \in Callers |-> TRUE]
    /\ heard = {}

\* Caller c asks at priority p, fresh or not, with a signal (s) or with none. A plain get joins the
\* flight out (raising it to p, heard by the try out), else gives the kept answer, else starts a
\* flight; a fresh get starts one in any case: the flight out ends (its callers get STALE) and the
\* kept answer stays beside the new one.
Gets(c, fresh, p, s) ==
    /\ caller[c] = "idle"
    /\ fresh => Started # Flights
    /\ how' = [d \in Callers |-> IF d = c /\ fresh THEN "fresh" ELSE "plain"]
    /\ CASE flight # 0 /\ (~fresh \/ Bug("fresh_joins")) /\ ~Bug("no_join") ->
              /\ caller' = [caller EXCEPT ![c] = "waiting"]
              /\ joined' = [joined EXCEPT ![c] = flight]
              /\ prio' = IF Bug("join_lowers") THEN p
                         ELSE IF Bug("join_no_raise") THEN prio
                         ELSE Max(prio, p)
              /\ heard' = Hears(prio, prio', flight \notin between)
              /\ UNCHANGED <<held, kept_from, flight, landed, tries, waits>>
         [] flight = 0 /\ held /\ (~fresh \/ Bug("fresh_gives_kept")) ->
              /\ caller' = [caller EXCEPT ![c] = "answered"]
              /\ joined' = [joined EXCEPT ![c] = kept_from]
              /\ UNCHANGED <<held, kept_from, flight, landed, tries, prio, waits, heard>>
         [] OTHER ->
              LET f == Cardinality(Started) + 1
                  ends == fresh /\ flight # 0 /\ ~Bug("no_join")
              IN
              /\ f \in Flights
              /\ landed' = [g \in Flights |->
                     IF g = f THEN "out"
                     ELSE IF ends /\ g = flight THEN "replaced"
                     ELSE landed[g]]
              /\ caller' = [d \in Callers |->
                     IF d = c THEN "waiting"
                     ELSE IF ends /\ d \in Waiting(flight) /\ ~Bug("fresh_strands_callers") THEN "stale"
                     ELSE caller[d]]
              /\ flight' = f
              /\ joined' = [joined EXCEPT ![c] = f]
              /\ tries' = 1
              /\ prio' = p
              /\ heard' = {}
              /\ held' = (held /\ ~Bug("fresh_drops_kept"))
              /\ waits' = IF ends THEN waits \ {flight} ELSE waits
              /\ UNCHANGED kept_from
    /\ ask' = [d \in Callers |->
           IF caller'[d] # "waiting" THEN 0 ELSE IF d = c THEN p ELSE ask[d]]
    /\ sig' = [d \in Callers |->
           IF caller'[d] # "waiting" THEN TRUE ELSE IF d = c THEN s ELSE sig[d]]
    /\ UNCHANGED <<late, between>>

\* The flight out is over and none of it is kept: back to the answer kept before it, if any.
Ended == flight' = 0 /\ tries' = 0 /\ prio' = 0 /\ heard' = {}

\* Flight f's try fails with tries left: its policy's wait starts (a timer), with no try out.
TryFails(f) ==
    /\ landed[f] = "out" /\ f = flight /\ tries < Attempts /\ f \notin between
    /\ IF Bug("fail_first_try")
       THEN /\ landed' = [landed EXCEPT ![f] = "failed"]
            /\ caller' = [c \in Callers |-> IF c \in Waiting(f) THEN "failed" ELSE caller[c]]
            /\ Ended
            /\ UNCHANGED <<between, waits>>
       ELSE /\ between' = between \cup {f}
            /\ waits' = waits \cup {f}
            /\ UNCHANGED <<landed, caller, flight, tries, prio, heard>>
    /\ Asks /\ Plain
    /\ UNCHANGED <<held, kept_from, late, joined>>

\* Flight f's wait between tries is over (its timer fires): the next try is out, inside the flight.
WaitEnds(f) ==
    /\ f \in waits
    /\ waits' = waits \ {f}
    /\ between' = between \ {f}
    /\ tries' = IF f = flight THEN tries + 1 ELSE tries
    /\ Plain
    /\ UNCHANGED <<held, kept_from, flight, landed, late, caller, joined, prio, ask, sig, heard>>

\* Flight f's policy's deadline passes: in the wait between its tries or with its last try out,
\* its timer fires (the try out is aborted, the wait cancelled); with a try out that has tries
\* left, that try fails and its wait would end past the deadline. Every caller gets the timeout,
\* and nothing is kept.
Deadline(f) ==
    /\ landed[f] = "out" /\ f = flight
    /\ landed' = [landed EXCEPT ![f] = "timedout"]
    /\ caller' = [c \in Callers |->
           IF c \in Waiting(f) THEN (IF Bug("timeout_stales") THEN "stale" ELSE "timedout")
           ELSE caller[c]]
    /\ Ended
    /\ waits' = IF Bug("deadline_keeps_wait") THEN waits ELSE waits \ {f}
    /\ Asks /\ Plain
    /\ UNCHANGED <<held, kept_from, late, joined, between>>

\* Flight f lands: its callers hear it; an answer may be kept (`keep`), a failure (its last try's)
\* never is. An answer not kept leaves the answer kept before it.
Lands(f, outcome, keep) ==
    /\ landed[f] = "out" /\ f \notin between
    /\ outcome = "failed" => tries = Attempts
    /\ ~(Bug("shared_never_lands") /\ Cardinality(Waiting(f)) > 1)
    /\ landed' = [landed EXCEPT ![f] = outcome]
    /\ caller' = [c \in Callers |->
           IF c \in Waiting(f)
           THEN (IF outcome = "ok" THEN "answered"
                 ELSE IF Bug("failure_stales_joiners") /\ Cardinality(Waiting(f)) > 1 THEN "stale"
                 ELSE "failed")
           ELSE caller[c]]
    /\ IF f = flight
       THEN /\ Ended
            /\ IF (outcome = "ok" /\ keep) \/ (outcome = "failed" /\ Bug("keep_failure"))
               THEN held' = TRUE /\ kept_from' = f
               ELSE UNCHANGED <<held, kept_from>>
       ELSE UNCHANGED <<flight, held, kept_from, tries, prio, heard>>
    /\ Asks /\ Plain
    /\ UNCHANGED <<late, joined, between, waits>>

\* The work of a flight that was dropped, replaced or aborted lands anyway: nobody hears it,
\* nothing is kept.
LandsLate(f) ==
    /\ landed[f] \in {"dropped", "replaced", "aborted"} /\ f \notin late /\ f \notin between
    /\ late' = late \cup {f}
    /\ IF Bug("late_kept") /\ ~held /\ flight = 0
       THEN held' = TRUE /\ kept_from' = f
       ELSE UNCHANGED <<held, kept_from>>
    /\ Plain
    /\ UNCHANGED <<flight, landed, caller, joined, tries, prio, ask, between, waits, sig, heard>>

\* drop(key): the flight out ends, its callers get STALE, its wait between tries is cancelled; a
\* kept answer goes.
Drops ==
    /\ held \/ flight # 0
    /\ IF flight # 0
       THEN /\ landed' = [landed EXCEPT ![flight] = "dropped"]
            /\ caller' = IF Bug("drop_forgets_callers") THEN caller
                         ELSE [c \in Callers |-> IF c \in Waiting(flight) THEN "stale" ELSE caller[c]]
       ELSE UNCHANGED <<landed, caller>>
    /\ waits' = IF Bug("drop_keeps_wait") THEN waits ELSE waits \ {flight}
    /\ held' = FALSE
    /\ Ended
    /\ Asks /\ Plain
    /\ UNCHANGED <<kept_from, late, joined, between>>

\* A caller's signal aborts: it gets STALE at once; the last one out stops the work. A caller that
\* leaves does not take its raise back. A caller with no signal never leaves.
Leaves(c) ==
    /\ caller[c] = "waiting" /\ sig[c]
    /\ LET f == joined[c]
           rest == Waiting(f) \ {c}
           stops == rest = {} \/ (Bug("pin_ignored") /\ \A d \in rest : ~sig[d])
       IN
       IF stops /\ ~Bug("leave_keeps_flight")
       THEN /\ caller' = [d \in Callers |-> IF d = c \/ d \in rest THEN "stale" ELSE caller[d]]
            /\ landed' = [landed EXCEPT ![f] = "aborted"]
            /\ waits' = waits \ {f}
            /\ IF f = flight THEN Ended ELSE UNCHANGED <<flight, tries, prio, heard>>
       ELSE /\ caller' = [caller EXCEPT ![c] = "stale"]
            /\ UNCHANGED <<landed, flight, tries, waits, heard>>
            /\ prio' = IF Bug("leave_lowers") /\ f = flight
                       THEN CHOOSE q \in Priorities : (\E d \in rest : ask[d] = q) /\ \A d \in rest : ask[d] <= q
                       ELSE prio
    /\ Asks /\ Plain
    /\ UNCHANGED <<held, kept_from, late, joined, between>>

\* A kept answer's time is up (seen by a get with no flight out).
Expires ==
    /\ held /\ flight = 0
    /\ held' = FALSE
    /\ Plain
    /\ UNCHANGED <<kept_from, flight, landed, late, caller, joined, tries, prio, ask, between, waits,
                   sig, heard>>

\* A caller that heard its answer asks again.
AsksAgain(c) ==
    /\ caller[c] \in {"answered", "failed", "timedout", "stale"}
    /\ caller' = [caller EXCEPT ![c] = "idle"]
    /\ Plain
    /\ UNCHANGED <<held, kept_from, flight, landed, late, joined, tries, prio, ask, between, waits,
                   sig, heard>>

App ==
    \/ \E c \in Callers, fresh \in BOOLEAN, p \in Priorities, s \in BOOLEAN : Gets(c, fresh, p, s)
    \/ \E f \in Flights : LandsLate(f)
    \/ Drops
    \/ \E f \in Flights : Deadline(f)
    \/ \E c \in Callers : Leaves(c)
    \/ Expires
    \/ \E c \in Callers : AsksAgain(c)

\* What each flight is owed: its work, which the code waits on, ends (each try with an answer or a
\* failure), and the wait between its tries ends. Work that never ends holds its callers for ever,
\* in any code. The deadline is the app's: a policy with no deadline has none.
Owers == Flights
Busy(f) == landed[f] = "out"
OwedBy(f) ==
    \/ TryFails(f)
    \/ WaitEnds(f)
    \/ \E outcome \in {"ok", "failed"}, keep \in BOOLEAN : Lands(f, outcome, keep)

OneFlight == P!OneFlight({f \in Flights : landed[f] = "out"})
KeptIsAnAnswer == held => P!KeptIsAnAnswer(TRUE, landed[kept_from])
NoCallerHangs == \A c \in Callers :
    caller[c] = "waiting" => P!WaitsOnAFlight(TRUE, landed[joined[c]])
LastOutStops == \A f \in Flights : P!OutHasACaller(landed[f] = "out", Waiting(f))
CallerHears == \A c \in Callers : ~P!Heard(caller[c] = "waiting") ~> P!Heard(caller[c] = "waiting")

\* A fresh get waits on a flight its own get started.
FreshStarts == [][\A c \in Callers :
    (caller[c] = "idle" /\ caller'[c] # "idle" /\ how'[c] = "fresh")
        => P!FreshRuns(caller'[c] = "waiting", landed[joined'[c]] = "unborn")]_vars

\* While flights start and end, the kept answer stays; only a drop or its time takes it.
KeptBeside == [][\A f \in Flights :
    (held /\ landed'[f] # landed[f] /\ landed'[f] \in {"out", "ok", "failed", "aborted", "timedout"})
        => P!KeptStays(held')]_vars

\* A flight fails only with its last try.
FailsAfterLastTry == [][\A f \in Flights :
    (landed[f] = "out" /\ landed'[f] = "failed") => P!FailsAfterLastTry(tries, Attempts)]_vars

\* A flight ended in the wait between its tries runs no try after it.
NoTryAfterEnd == [][\A f \in Flights :
    (landed[f] \in {"dropped", "replaced", "aborted"} /\ f \in between)
        => P!EndedTriesNoMore(f \in between')]_vars

\* Every caller waiting on a flight that fails gets the failure.
FailureToAll == [][\A f \in Flights, c \in Callers :
    (landed[f] = "out" /\ landed'[f] = "failed" /\ c \in Waiting(f)) => P!GetsTheFailure(caller'[c])]_vars

\* The flight out is never lowered.
NeverLowered == [][(flight # 0 /\ flight' = flight) => P!NeverLowered(prio, prio')]_vars

\* The flight out is at least at the priority of every caller waiting on it.
RaisedToCallers == \A c \in Callers :
    (flight # 0 /\ caller[c] = "waiting" /\ joined[c] = flight) => P!AtTheHighest(prio, ask[c])

\* A caller with no signal holds its flight: no caller leaving aborts it.
HeldUntilLands == [][\A c \in Callers :
    (caller[c] = "waiting" /\ ~sig[c]) => P!Holds(landed'[joined[c]] = "aborted")]_vars

\* Every caller waiting on a flight whose deadline passed gets the timeout.
TimeoutToAll == [][\A f \in Flights, c \in Callers :
    (landed[f] = "out" /\ landed'[f] = "timedout" /\ c \in Waiting(f))
        => P!GetsTheTimeout(caller'[c])]_vars

\* A flight out of time in the wait between its tries runs no try after it.
NoTryAfterDeadline == [][\A f \in Flights :
    (landed[f] = "timedout" /\ f \in between) => P!NoneStartsAfter(f \in between')]_vars

\* A raise made while a try of the flight out is out is heard by that try.
RaiseHeard == [][(flight # 0 /\ flight' = flight /\ prio' > prio /\ flight \notin between)
    => P!HearsRaise(tries \in heard')]_vars

\* Only the try out hears a raise: never one before it, and none in the wait between tries.
OnlyTheTryOut == [][\A n \in heard' \ heard :
    P!OnlyTheTryOut(n = tries' /\ flight' \notin between')]_vars
====

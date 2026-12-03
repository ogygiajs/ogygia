---- MODULE RegionHole ----
\* A hole (a deferred region) and its answers (packages/core/src/runtime/core.ts: #connect,
\* #hole_armed, #server, #bind, #fetch_html, #fetch_failed, #answered, #teardown). It moves its
\* hole and hole-answer machines, read from their generated modules.
\*
\* The app puts the hole on the page (a new lifetime: its schedule is armed, unless an answer is up
\* already) and takes it off (its lifetime ends: the hole goes idle, its retry and its fetch's place
\* go with it, its answer stays). Its schedule fires: it fetches its address. A refresh re-mints it
\* at a new address (the fetch out at the old one is left). An answer at its address lands from
\* elsewhere (a twin's fetch, a batch, a write). Each fetch it started lands (the network's step)
\* with an answer, a kept fallback, a failure or a refusal; a fetch that lands for a lifetime or an
\* address the hole is no longer at is STALE. A failure with nothing on screen waits for its retry
\* timer (the code's step), then arms its schedule again.
EXTENDS Prelude, Planted

CONSTANTS Addresses, MaxVisits, MaxFetches, MaxTries, MaxArrivals

Fetches == 1..MaxFetches

Hole == INSTANCE Machine_core_region_machines_hole WITH state <- "idle", stopped <- FALSE
Answer == INSTANCE Machine_core_region_machines_hole_answer WITH state <- "none", stopped <- FALSE

VARIABLES dom, visit, addr, hole, tries, answer, shown, landed, fetch, current, arrived

vars == <<dom, visit, addr, hole, tries, answer, shown, landed, fetch, current, arrived>>

P == INSTANCE HolePromise

HoleMay(to) == to \in Hole!Steps[hole]
AnswerMay(to) == to \in Answer!Steps[answer]

Unborn == [state |-> "unborn", addr |-> "none", visit |-> 0]
Started == {f \in Fetches : fetch[f].state # "unborn"}
First == CHOOSE a \in Addresses : TRUE

Init ==
    /\ dom = "out"
    /\ visit = 0
    /\ addr = First
    /\ hole = Hole!Initial
    /\ tries = 0
    /\ answer = Answer!Initial
    /\ shown = [addr |-> "none", visit |-> 0]
    /\ landed = FALSE
    /\ fetch = [f \in Fetches |-> Unborn]
    /\ current = 0
    /\ arrived = 0

\* Every move of the hole and of its answer is along an arrow of its machine.
Arrows ==
    /\ hole' # hole => hole' \in Hole!Steps[hole]
    /\ answer' # answer => answer' \in Answer!Steps[answer]

Paints(kind) ==
    /\ AnswerMay(kind)
    /\ answer' = kind
    /\ shown' = [addr |-> addr, visit |-> visit]
    /\ landed' = TRUE

\* The app puts the hole on the page: a new lifetime. With no answer up, its schedule is armed.
Connects ==
    /\ dom = "out"
    /\ visit < MaxVisits
    /\ dom' = "in"
    /\ visit' = visit + 1
    /\ IF answer = "none" /\ hole \in {"idle", "failed"} /\ HoleMay("armed")
       THEN hole' = "armed" /\ tries' = 0
       ELSE UNCHANGED <<hole, tries>>
    /\ landed' = FALSE
    /\ UNCHANGED <<addr, answer, shown, fetch, current, arrived>>

\* The app takes the hole off the page: its lifetime ends, and the hole rests.
Leaves ==
    /\ dom = "in"
    /\ dom' = "out"
    /\ hole' = IF hole = "idle" \/ (Bug("leave_keeps_retry") /\ hole = "retrying") THEN hole
               ELSE "idle"
    /\ current' = 0
    /\ landed' = FALSE
    /\ UNCHANGED <<visit, addr, tries, answer, shown, fetch, arrived>>
    /\ Arrows

\* Its schedule fires, or a refresh asks it again: it fetches its address, in this lifetime.
Fires ==
    /\ dom = "in"
    /\ hole # "fetching"
    /\ HoleMay("fetching")
    /\ Cardinality(Started) < MaxFetches
    /\ LET f == Cardinality(Started) + 1 IN
       /\ fetch' = [fetch EXCEPT ![f] = [state |-> "out", addr |-> addr, visit |-> visit]]
       /\ current' = f
    /\ hole' = "fetching"
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, tries, answer, shown, arrived>>

\* A refresh re-mints the hole at a new address: a fetch out at the old one is left.
Remints ==
    /\ dom = "in"
    /\ \E a \in Addresses \ {addr} :
       /\ addr' = a
       /\ IF hole = "fetching" /\ HoleMay("idle") THEN hole' = "idle" ELSE UNCHANGED hole
    /\ current' = 0
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, tries, answer, shown, fetch, arrived>>

\* An answer at its address lands from elsewhere (a twin, a batch, a write): it paints, and the
\* hole's own waiting ends.
Arrives(kind) ==
    /\ dom = "in"
    /\ hole # "fetching"
    /\ arrived < MaxArrivals
    /\ arrived' = arrived + 1
    /\ Paints(kind)
    /\ hole' = IF hole \in {"armed", "retrying", "failed"} /\ ~(Bug("twin_keeps_retry") /\ hole = "retrying")
               THEN "idle" ELSE hole
    /\ UNCHANGED <<dom, visit, addr, tries, fetch, current>>

App ==
    \/ Connects
    \/ Leaves
    \/ Fires
    \/ Remints
    \/ \E kind \in {"answered", "kept"} : Arrives(kind)

\* Fetch f lands. For the hole's own fetch (its lifetime, its address): an answer paints; a failure
\* retries while nothing is on screen and it has tries left, rests with an answer up, and fails once
\* out of tries; a refusal fails. For any other: nothing, unless a bug paints it.
Lands(f, outcome) ==
    /\ fetch[f].state = "out"
    /\ fetch' = [fetch EXCEPT ![f].state = "landed"]
    /\ LET mine == f = current /\ dom = "in" /\ fetch[f].addr = addr /\ fetch[f].visit = visit IN
       IF mine \/ (Bug("late_paints") /\ outcome = "answered")
       THEN /\ current' = IF mine THEN 0 ELSE current
            /\ CASE outcome \in {"answered", "kept"} ->
                      /\ AnswerMay(outcome)
                      /\ answer' = outcome
                      /\ shown' = [addr |-> fetch[f].addr, visit |-> fetch[f].visit]
                      /\ landed' = TRUE
                      /\ hole' = IF mine THEN "idle" ELSE hole
                      /\ UNCHANGED tries
                 [] outcome = "failed" ->
                      /\ IF answer # "none"
                         THEN /\ hole' = IF Bug("retry_over_answer") THEN "retrying" ELSE "idle"
                              /\ IF Bug("fail_shows_fallback") /\ answer = "answered"
                                 THEN answer' = "kept" ELSE UNCHANGED answer
                              /\ UNCHANGED tries
                         ELSE IF tries + 1 < MaxTries
                         THEN hole' = "retrying" /\ tries' = tries + 1 /\ UNCHANGED answer
                         ELSE hole' = "failed" /\ UNCHANGED <<tries, answer>>
                      /\ landed' = FALSE
                      /\ UNCHANGED shown
                 [] outcome = "refused" ->
                      /\ hole' = IF Bug("refused_keeps_fetching") THEN hole ELSE "failed"
                      /\ landed' = FALSE
                      /\ UNCHANGED <<tries, answer, shown>>
       ELSE /\ landed' = FALSE
            /\ UNCHANGED <<hole, tries, answer, shown, current>>
    /\ UNCHANGED <<dom, visit, addr, arrived>>
    /\ Arrows

\* Its retry timer fires: its schedule is armed again, its tries kept.
Retries ==
    /\ hole = "retrying"
    /\ dom = "in"
    /\ ~Bug("retry_timer_lost")
    /\ HoleMay("armed")
    /\ hole' = "armed"
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, tries, answer, shown, fetch, current, arrived>>

\* What is owed: each fetch out lands, and a hole on the page that waits on its own fetch or its
\* retry timer gets on.
Owers == {<<"fetch", f>> : f \in Fetches} \cup {<<"hole", 0>>}
Busy(o) == IF o[1] = "hole" THEN dom = "in" /\ hole \in {"fetching", "retrying"}
           ELSE fetch[o[2]].state = "out"
OwedBy(o) ==
    \/ o[1] = "hole" /\ Retries
    \/ o[1] = "fetch" /\ \E outcome \in {"answered", "kept", "failed", "refused"} : Lands(o[2], outcome)

ForIt == [][shown' # shown =>
              P!ForIt(TRUE, shown'.addr, shown'.visit, addr', visit')]_vars
OnlyAnAnswerChangesIt == [][P!OnlyAnAnswerChangesIt(answer' # answer, landed')]_vars
NoRetryOverAnswer == P!NoRetryOverAnswer(hole = "retrying", answer # "none")
LeftAtRest == P!LeftAtRest(dom = "out", hole = "idle")
Settles == (dom = "in" /\ hole \in {"fetching", "retrying"})
               ~> P!Settles(dom = "in" /\ hole \in {"fetching", "retrying"})
====

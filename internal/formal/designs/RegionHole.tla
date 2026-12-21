---- MODULE RegionHole ----
\* A hole (a deferred region) and its answers (packages/core/src/runtime/core.ts: #connect,
\* #hole_armed, #put_back, #server, #renew, #bind, #fetch_html, #fetch_failed, #answered,
\* #teardown), over the frame store that holds each address's newest answer
\* (runtime/frame-store.ts). It moves its hole and hole-answer machines, read from their generated
\* modules.
\*
\* The app puts the hole on the page (a new lifetime) and takes it off (its lifetime ends: the hole
\* goes idle and lets go of its address, and its schedule, its retry and its fetch go with it; its
\* answer stays). With no answer up it is armed; with one, it binds to its address at once and is
\* handed what the store holds there. Its schedule fires: it binds to its address and is handed the
\* answer the store holds there, or else fetches it. A refresh re-mints it at a new address: a hole
\* bound to its address binds to the new one and fetches it at once (a revalidate), and the fetch
\* out at the old one is called off; a hole not bound yet only takes the new address. An answer at its
\* address lands from elsewhere (a twin's fetch, a batch, a write): the store keeps it, and a hole
\* bound there paints it. Each fetch it started lands (the network's step) with an answer, a kept
\* fallback, a failure or a refusal. A fetch the hole no longer waits on (it left, or was re-minted)
\* was called off with it, so its landing does nothing; and the hole's own answer that lands after
\* another landed at its address since it asked is older, and the store drops it. A failure with
\* nothing on screen and tries left waits for the page's try (runtime/hole-retries.ts), then arms
\* its schedule again (a revalidate fetches again at once); or the page gives it up (`retrying ->
\* failed`). A failure with an answer up rests, unless it was its last try. `MaxTries` is the
\* policy's tries as one hole sees them; the page's shared budget, its batch of waiting holes and the
\* try a hole hands back are PageRetry.tla's. A refusal here is a final one (a whole document, a
\* redirect, a 403 for anything but another build): it fails the hole, and is not held at the
\* address once the hole heard it (frame-store.ts `ensure`, #1752): the next ask there fetches. A
\* 403 that names another build (`sig`, `shape`, `foreign-key`) is asked once more
\* (`region_other_build`, #1752), which this design leaves out. A hole's failure, once final, is
\* told (a coded message); a fetch called off tells nothing.
EXTENDS Prelude, Planted

CONSTANTS Addresses, MaxVisits, MaxFetches, MaxTries, MaxArrivals

Fetches == 1..MaxFetches
Kinds == {"answered", "kept"}

Hole == INSTANCE Machine_core_region_machines_hole WITH state <- "idle", stopped <- FALSE
Answer == INSTANCE Machine_core_region_machines_hole_answer WITH state <- "none", stopped <- FALSE

VARIABLES dom, visit, addr, bound, hole, tries, again, answer, shown, landed, fetch, current,
          arrived, stored, told

vars == <<dom, visit, addr, bound, hole, tries, again, answer, shown, landed, fetch, current,
          arrived, stored, told>>

P == INSTANCE HolePromise

HoleMay(to) == to \in Hole!Steps[hole]
AnswerMay(to) == to \in Answer!Steps[answer]

Unborn == [state |-> "unborn", addr |-> "none", visit |-> 0, beaten |-> FALSE]
Started == {f \in Fetches : fetch[f].state # "unborn"}
First == CHOOSE a \in Addresses : TRUE

Init ==
    /\ dom = "out"
    /\ visit = 0
    /\ addr = First
    /\ bound = FALSE
    /\ hole = Hole!Initial
    /\ tries = 0
    /\ again = FALSE
    /\ answer = Answer!Initial
    /\ shown = [addr |-> "none", visit |-> 0]
    /\ landed = FALSE
    /\ fetch = [f \in Fetches |-> Unborn]
    /\ current = 0
    /\ arrived = 0
    /\ stored = [a \in Addresses |-> "none"]
    /\ told = FALSE

\* Every move of the hole and of its answer is along an arrow of its machine.
Arrows ==
    /\ hole' # hole => hole' \in Hole!Steps[hole]
    /\ answer' # answer => answer' \in Answer!Steps[answer]

\* What was told stays told while the hole stays failed, and goes when it leaves `failed`.
KeepsTold == told' = (hole' = "failed" /\ told)

\* An answer of `kind` for address `a` in lifetime `v` paints.
Paints(kind, a, v) ==
    /\ AnswerMay(kind)
    /\ answer' = kind
    /\ shown' = [addr |-> a, visit |-> v]
    /\ landed' = TRUE

\* The hole binds to address `a` in lifetime `v`: the store hands it the answer it holds there.
Handed(a, v) ==
    IF stored[a] # "none" THEN Paints(stored[a], a, v)
    ELSE landed' = FALSE /\ UNCHANGED <<answer, shown>>

\* A fetch of address `a` goes out, the hole's own.
Asks(a) ==
    /\ Cardinality(Started) < MaxFetches
    /\ LET f == Cardinality(Started) + 1 IN
       /\ fetch' = [fetch EXCEPT ![f] = [state |-> "out", addr |-> a, visit |-> visit,
                                          beaten |-> FALSE]]
       /\ current' = f

\* The app puts the hole on the page: a new lifetime. With no answer up, its schedule is armed;
\* with one, it binds to its address and is handed what the store holds there.
Connects ==
    /\ dom = "out"
    /\ visit < MaxVisits
    /\ dom' = "in"
    /\ visit' = visit + 1
    /\ IF answer = "none"
       THEN /\ IF hole \in {"idle", "failed"} /\ HoleMay("armed")
               THEN hole' = "armed" /\ tries' = 0
               ELSE UNCHANGED <<hole, tries>>
            /\ landed' = FALSE
            /\ UNCHANGED <<bound, answer, shown>>
       ELSE /\ bound' = TRUE
            /\ Handed(addr, visit + 1)
            /\ UNCHANGED <<hole, tries>>
    /\ KeepsTold
    /\ UNCHANGED <<addr, again, fetch, current, arrived, stored>>
    /\ Arrows

\* The app takes the hole off the page: its lifetime ends, it lets go of its address, and the hole
\* rests. Its fetch out is called off.
Leaves ==
    /\ dom = "in"
    /\ dom' = "out"
    /\ hole' = IF hole = "idle" \/ (Bug("leave_keeps_retry") /\ hole = "retrying") THEN hole
               ELSE "idle"
    /\ bound' = FALSE
    /\ current' = 0
    /\ landed' = FALSE
    /\ KeepsTold
    /\ UNCHANGED <<visit, addr, tries, again, answer, shown, fetch, arrived, stored>>
    /\ Arrows

\* Its schedule fires: it binds to its address. Handed an answer there, it paints it and rests;
\* else it fetches the address.
Fires ==
    /\ dom = "in"
    /\ hole = "armed"
    /\ IF ~bound /\ stored[addr] # "none"
       THEN /\ HoleMay("idle")
            /\ hole' = "idle"
            /\ Paints(stored[addr], addr, visit)
            /\ UNCHANGED <<again, fetch, current>>
       ELSE /\ HoleMay("fetching")
            /\ hole' = "fetching"
            /\ again' = FALSE
            /\ Asks(addr)
            /\ landed' = FALSE
            /\ UNCHANGED <<answer, shown>>
    /\ bound' = TRUE
    /\ told' = FALSE
    /\ UNCHANGED <<dom, visit, addr, tries, arrived, stored>>

\* A refresh re-mints the hole at a new address. Bound, it binds to the new one (handed what the
\* store holds there) and fetches it at once, again: the fetch out at the old one is called off.
\* Not bound yet, it only takes the new address.
Remints ==
    /\ dom = "in"
    /\ \E a \in Addresses \ {addr} :
       /\ addr' = a
       /\ IF bound
          THEN /\ hole = "fetching" \/ HoleMay("fetching")
               /\ hole' = "fetching"
               /\ tries' = IF hole \in {"armed", "retrying"} THEN tries ELSE 0
               /\ again' = TRUE
               /\ Asks(a)
               /\ Handed(a, visit)
               /\ told' = FALSE
          ELSE /\ landed' = FALSE
               /\ UNCHANGED <<hole, tries, again, fetch, current, answer, shown>>
               /\ KeepsTold
    /\ UNCHANGED <<dom, visit, bound, arrived, stored>>

\* An answer at its address lands from elsewhere (a twin, a batch, a write), even while its own
\* fetch is out: the store keeps it (the hole's own, landing later, is older). Bound there, the
\* hole paints it, and its own waiting ends (a fetch out still lands).
Arrives(kind) ==
    /\ dom = "in"
    /\ arrived < MaxArrivals
    /\ arrived' = arrived + 1
    /\ stored' = [stored EXCEPT ![addr] = kind]
    /\ fetch' = IF current # 0 THEN [fetch EXCEPT ![current].beaten = TRUE] ELSE fetch
    /\ IF bound
       THEN /\ Paints(kind, addr, visit)
            /\ hole' = IF hole \in {"armed", "retrying", "failed"}
                          /\ ~(Bug("twin_keeps_retry") /\ hole = "retrying")
                       THEN "idle" ELSE hole
       ELSE /\ landed' = FALSE
            /\ UNCHANGED <<hole, answer, shown>>
    /\ KeepsTold
    /\ UNCHANGED <<dom, visit, addr, bound, tries, again, current>>

App ==
    \/ Connects
    \/ Leaves
    \/ Fires
    \/ Remints
    \/ \E kind \in Kinds : Arrives(kind)

\* Fetch f lands. The hole's own (the fetch it waits on): an answer paints, unless another landed
\* at its address since it asked; a failure retries while nothing is on screen and it has tries
\* left, rests with an answer up, and fails once out of tries, told; a refusal fails, told. Any
\* other was called off: nothing, told nothing, unless a bug paints it or tells it.
Lands(f, outcome) ==
    /\ fetch[f].state = "out"
    /\ fetch' = [fetch EXCEPT ![f].state = "landed"]
    /\ IF f = current
       THEN /\ current' = 0
            /\ CASE outcome \in Kinds ->
                      /\ IF fetch[f].beaten
                         THEN landed' = FALSE /\ UNCHANGED <<answer, shown, stored>>
                         ELSE /\ Paints(outcome, fetch[f].addr, fetch[f].visit)
                              /\ stored' = [stored EXCEPT ![fetch[f].addr] = outcome]
                      /\ hole' = "idle"
                      /\ KeepsTold
                      /\ UNCHANGED tries
                 [] outcome = "failed" ->
                      /\ LET last == tries + 1 >= MaxTries IN
                         IF answer # "none"
                         THEN /\ hole' = IF last THEN "failed"
                                         ELSE IF Bug("retry_over_answer") THEN "retrying"
                                         ELSE "idle"
                              /\ IF Bug("fail_shows_fallback") /\ answer = "answered"
                                 THEN answer' = "kept" ELSE UNCHANGED answer
                              /\ UNCHANGED tries
                         ELSE IF ~last
                         THEN hole' = "retrying" /\ tries' = tries + 1 /\ UNCHANGED answer
                         ELSE hole' = "failed" /\ UNCHANGED <<tries, answer>>
                      /\ landed' = FALSE
                      /\ told' = (hole' = "failed" /\ ~Bug("fail_untold"))
                      /\ UNCHANGED <<shown, stored>>
                 [] outcome = "refused" ->
                      /\ hole' = IF Bug("refused_keeps_fetching") THEN hole ELSE "failed"
                      /\ landed' = FALSE
                      /\ told' = (hole' = "failed")
                      /\ UNCHANGED <<tries, answer, shown, stored>>
       ELSE /\ UNCHANGED current
            /\ IF Bug("late_paints") /\ outcome = "answered"
               THEN /\ Paints(outcome, fetch[f].addr, fetch[f].visit)
                    /\ UNCHANGED <<hole, tries, stored>>
                    /\ KeepsTold
               ELSE /\ landed' = FALSE
                    /\ told' = IF Bug("stale_told") /\ outcome \in {"failed", "refused"}
                               THEN TRUE ELSE told
                    /\ UNCHANGED <<hole, tries, answer, shown, stored>>
    /\ UNCHANGED <<dom, visit, addr, bound, again, arrived>>
    /\ Arrows

\* The page gives it up while it waits for the page's try: failed, told.
GivenUp ==
    /\ hole = "retrying"
    /\ dom = "in"
    /\ ~Bug("retry_timer_lost")
    /\ HoleMay("failed")
    /\ hole' = "failed"
    /\ told' = ~Bug("fail_untold")
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, bound, tries, again, answer, shown, fetch, current, arrived,
                   stored>>

\* The page's try comes, its tries kept: its schedule is armed again; a revalidate fetches again
\* at once.
Retries ==
    /\ hole = "retrying"
    /\ dom = "in"
    /\ ~Bug("retry_timer_lost")
    /\ IF again
       THEN /\ HoleMay("fetching")
            /\ hole' = "fetching"
            /\ Asks(addr)
       ELSE /\ HoleMay("armed")
            /\ hole' = "armed"
            /\ UNCHANGED <<fetch, current>>
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, bound, tries, again, answer, shown, arrived, stored, told>>

\* What is owed: a hole on the page that waits on its own fetch or the page's try gets on (its fetch
\* lands, the page tries or gives it up), and each fetch it no longer waits on lands.
Owers == {<<"fetch", f>> : f \in Fetches} \cup {<<"hole", 0>>}
Busy(o) == IF o[1] = "hole" THEN dom = "in" /\ hole \in {"fetching", "retrying"}
           ELSE fetch[o[2]].state = "out" /\ o[2] # current
OwnLands == current # 0 /\ \E outcome \in Kinds \cup {"failed", "refused"} : Lands(current, outcome)
OwedBy(o) ==
    \/ o[1] = "hole" /\ (Retries \/ GivenUp \/ OwnLands)
    \/ o[1] = "fetch" /\ o[2] # current /\ \E outcome \in Kinds \cup {"failed", "refused"} :
                                             Lands(o[2], outcome)

ForIt == [][shown' # shown =>
              P!ForIt(TRUE, shown'.addr, shown'.visit, addr', visit')]_vars
OnlyAnAnswerChangesIt == [][P!OnlyAnAnswerChangesIt(answer' # answer, landed')]_vars
NoRetryOverAnswer == P!NoRetryOverAnswer(hole = "retrying", answer # "none")
LeftAtRest == P!LeftAtRest(dom = "out", hole = "idle")
FailureTold == P!FailureTold(hole = "failed", told)
ToldOnlyItsOwn == [][P!ToldOnlyItsOwn(~told /\ told', hole' = "failed")]_vars
Settles == ~P!Settles(dom = "in" /\ hole \in {"fetching", "retrying"})
               ~> P!Settles(dom = "in" /\ hole \in {"fetching", "retrying"})
====

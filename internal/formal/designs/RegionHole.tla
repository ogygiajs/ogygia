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
\* address the hole is no longer at is STALE. A failure with nothing on screen waits for the page's
\* try (the code's step, runtime/hole-retries.ts), then arms its schedule again; or the page gives
\* it up (`retrying -> failed`: the page's tries or its budget are spent). `MaxTries` is the policy's
\* tries as one hole sees them; the page's shared budget, its batch of waiting holes and the try a
\* hole hands back are PageRetry.tla's. A refusal stays at its address: whoever asks there later
\* is refused at once, with no fetch. A hole's failure, once final, is told (a coded message); a
\* fetch that lands STALE tells nothing.
\*
\* Views (packages/core/src/server/view.ts, the runtime's view id): the page is a stored copy,
\* rendered for another visitor, so whatever its HTML holds every visitor it is served to holds
\* alike. Its hole's capability carries `seen`, the varies the page had read by its mint
\* (`DocReads`), and no view id. Each fetch sends the browser's own view id (`x-ogygia-view`, minted
\* by the runtime at boot) and the capability; a fetch the server answered (an answer or a kept
\* fallback) is a view, and it counts the varies the hole's render read (`HoleReads`) less `seen`.
EXTENDS Prelude, Planted

CONSTANTS Addresses, MaxVisits, MaxFetches, MaxTries, MaxArrivals

Fetches == 1..MaxFetches

\* The varies the page read before its hole's capability was minted, and those the hole's render
\* reads.
DocReads == {"page"}
HoleReads == {"page", "hole"}

\* `current` while the hole asks an address that refused, with no fetch of its own.
AskedTheAddress == MaxFetches + 1

Hole == INSTANCE Machine_core_region_machines_hole WITH state <- "idle", stopped <- FALSE
Answer == INSTANCE Machine_core_region_machines_hole_answer WITH state <- "none", stopped <- FALSE

VARIABLES dom, visit, addr, hole, tries, answer, shown, landed, fetch, current, arrived, refused,
          told

vars == <<dom, visit, addr, hole, tries, answer, shown, landed, fetch, current, arrived, refused,
          told>>

P == INSTANCE HolePromise

HoleMay(to) == to \in Hole!Steps[hole]
AnswerMay(to) == to \in Answer!Steps[answer]

\* A fetch: its state, the address and lifetime it is for, the view id it sends (`browser`: the
\* browser's own; `page`: one the stored page carries), and the `seen` its capability carries.
Unborn == [state |-> "unborn", addr |-> "none", visit |-> 0, view |-> "browser", seen |-> DocReads]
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
    /\ refused = {}
    /\ told = FALSE

\* Every move of the hole and of its answer is along an arrow of its machine.
Arrows ==
    /\ hole' # hole => hole' \in Hole!Steps[hole]
    /\ answer' # answer => answer' \in Answer!Steps[answer]

\* What was told stays told while the hole stays failed, and goes when it leaves `failed`.
KeepsTold == told' = (hole' = "failed" /\ told)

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
    /\ KeepsTold
    /\ UNCHANGED <<addr, answer, shown, fetch, current, arrived, refused>>

\* The app takes the hole off the page: its lifetime ends, and the hole rests.
Leaves ==
    /\ dom = "in"
    /\ dom' = "out"
    /\ hole' = IF hole = "idle" \/ (Bug("leave_keeps_retry") /\ hole = "retrying") THEN hole
               ELSE "idle"
    /\ current' = 0
    /\ landed' = FALSE
    /\ KeepsTold
    /\ UNCHANGED <<visit, addr, tries, answer, shown, fetch, arrived, refused>>
    /\ Arrows

\* Its schedule fires, or a refresh asks it again: it fetches its address, in this lifetime. At an
\* address that refused, it asks the address, with no fetch (`RefusedAtOnce`).
Fires ==
    /\ dom = "in"
    /\ hole # "fetching"
    /\ HoleMay("fetching")
    /\ IF addr \in refused /\ ~Bug("refusal_forgotten")
       THEN /\ current' = AskedTheAddress
            /\ UNCHANGED fetch
       ELSE /\ Cardinality(Started) < MaxFetches
            /\ LET f == Cardinality(Started) + 1 IN
               /\ fetch' = [fetch EXCEPT ![f] =
                               [state |-> "out", addr |-> addr, visit |-> visit,
                                view |-> IF Bug("view_in_capability") THEN "page" ELSE "browser",
                                seen |-> IF Bug("seen_dropped") THEN {} ELSE DocReads]]
               /\ current' = f
    /\ hole' = "fetching"
    /\ told' = FALSE
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, tries, answer, shown, arrived, refused>>

\* A refresh re-mints the hole at a new address: a fetch out at the old one is left.
Remints ==
    /\ dom = "in"
    /\ \E a \in Addresses \ {addr} :
       /\ addr' = a
       /\ IF hole = "fetching" /\ HoleMay("idle") THEN hole' = "idle" ELSE UNCHANGED hole
    /\ current' = 0
    /\ landed' = FALSE
    /\ KeepsTold
    /\ UNCHANGED <<dom, visit, tries, answer, shown, fetch, arrived, refused>>

\* An answer at its address lands from elsewhere (a twin, a batch, a write), even while its own fetch
\* is out: it paints, and the hole's own waiting ends (a fetch out still lands).
Arrives(kind) ==
    /\ dom = "in"
    /\ arrived < MaxArrivals
    /\ arrived' = arrived + 1
    /\ Paints(kind)
    /\ hole' = IF hole \in {"armed", "retrying", "failed"} /\ ~(Bug("twin_keeps_retry") /\ hole = "retrying")
               THEN "idle" ELSE hole
    /\ KeepsTold
    /\ UNCHANGED <<dom, visit, addr, tries, fetch, current, refused>>

App ==
    \/ Connects
    \/ Leaves
    \/ Fires
    \/ Remints
    \/ \E kind \in {"answered", "kept"} : Arrives(kind)

\* Fetch f lands. For the hole's own fetch (its lifetime, its address): an answer paints; a failure
\* retries while nothing is on screen and it has tries left, rests with an answer up, and fails once
\* out of tries, told; a refusal fails, told. For any other: nothing, told nothing, unless a bug
\* paints it or tells it. A refusal stays at its address, whoever's fetch it was.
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
                      /\ KeepsTold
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
                      /\ told' = (hole' = "failed" /\ ~Bug("fail_untold"))
                      /\ UNCHANGED shown
                 [] outcome = "refused" ->
                      /\ hole' = IF Bug("refused_keeps_fetching") THEN hole ELSE "failed"
                      /\ landed' = FALSE
                      /\ told' = (hole' = "failed")
                      /\ UNCHANGED <<tries, answer, shown>>
       ELSE /\ landed' = FALSE
            /\ told' = IF Bug("stale_told") /\ outcome \in {"failed", "refused"} THEN TRUE ELSE told
            /\ UNCHANGED <<hole, tries, answer, shown, current>>
    /\ refused' = IF outcome = "refused" THEN refused \cup {fetch[f].addr} ELSE refused
    /\ UNCHANGED <<dom, visit, addr, arrived>>
    /\ Arrows

\* A hole that asked an address that refused is refused at once (the code's step): failed, told.
RefusedAtOnce ==
    /\ hole = "fetching"
    /\ current = AskedTheAddress
    /\ dom = "in"
    /\ HoleMay("failed")
    /\ hole' = "failed"
    /\ told' = TRUE
    /\ current' = 0
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, tries, answer, shown, fetch, arrived, refused>>

\* The page gives it up while it waits for the page's try: failed, told.
GivenUp ==
    /\ hole = "retrying"
    /\ dom = "in"
    /\ ~Bug("retry_timer_lost")
    /\ HoleMay("failed")
    /\ hole' = "failed"
    /\ told' = ~Bug("fail_untold")
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, tries, answer, shown, fetch, current, arrived, refused>>

\* The page's try comes: its schedule is armed again, its tries kept.
Retries ==
    /\ hole = "retrying"
    /\ dom = "in"
    /\ ~Bug("retry_timer_lost")
    /\ HoleMay("armed")
    /\ hole' = "armed"
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, tries, answer, shown, fetch, current, arrived, refused, told>>

\* What is owed: each fetch out lands, and a hole on the page that waits on its own fetch or the
\* page's try gets on.
Owers == {<<"fetch", f>> : f \in Fetches} \cup {<<"hole", 0>>}
Busy(o) == IF o[1] = "hole" THEN dom = "in" /\ hole \in {"fetching", "retrying"}
           ELSE fetch[o[2]].state = "out"
OwedBy(o) ==
    \/ o[1] = "hole" /\ (Retries \/ GivenUp \/ RefusedAtOnce)
    \/ o[1] = "fetch" /\ \E outcome \in {"answered", "kept", "failed", "refused"} : Lands(o[2], outcome)

ForIt == [][shown' # shown =>
              P!ForIt(TRUE, shown'.addr, shown'.visit, addr', visit')]_vars
OnlyAnAnswerChangesIt == [][P!OnlyAnAnswerChangesIt(answer' # answer, landed')]_vars
NoRetryOverAnswer == P!NoRetryOverAnswer(hole = "retrying", answer # "none")
LeftAtRest == P!LeftAtRest(dom = "out", hole = "idle")
RefusalStays == [][\A f \in Fetches :
                     fetch[f].state = "unborn" /\ fetch'[f].state = "out" =>
                     P!RefusalStays(fetch'[f].addr \in refused)]_vars
FailureTold == P!FailureTold(hole = "failed", told)
ToldOnlyItsOwn == [][P!ToldOnlyItsOwn(~told /\ told', hole' = "failed")]_vars
\* What the server counts of a fetch it answered as a view: the view id it sent, and the hole's
\* reads less the `seen` its capability carried.
ViewPerVisitor == \A f \in Fetches : fetch[f].state # "unborn" => P!ViewPerVisitor(fetch[f].view = "page")
SeenDedupes ==
    \A f \in Fetches : fetch[f].state # "unborn" => P!SeenDedupes(HoleReads \ fetch[f].seen, DocReads)
Settles == ~P!Settles(dom = "in" /\ hole \in {"fetching", "retrying"})
               ~> P!Settles(dom = "in" /\ hole \in {"fetching", "retrying"})
====

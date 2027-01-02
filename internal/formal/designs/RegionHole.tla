---- MODULE RegionHole ----
\* A hole (a deferred region) and its answers (packages/core/src/runtime/core.ts: #connect,
\* #hole_armed, #put_back, #server, #renew, #bind, #apply, #fetch_html, #fetch_failed, #answered,
\* #teardown), over the frame store that holds each address's newest answer
\* (runtime/frame-store.ts). It moves its hole and hole-answer machines, read from their generated
\* modules.
\*
\* The app puts the hole on the page (a new lifetime) and takes it off (its lifetime ends: the hole
\* goes idle and lets go of its address, and its schedule, its retry and its fetch go with it; its
\* answer stays). With no answer up it is armed; with one, it binds to its address at once and is
\* handed what the store holds there, and if that is nothing and the answer up is not for its
\* address, it fetches it at once. Its schedule fires: it binds to its address and is handed the
\* answer the store holds there, or else fetches it. A refresh re-mints it at a new address: a hole
\* bound to its address binds to the new one and fetches it at once (a revalidate), and the fetch
\* out at the old one is called off; a hole not bound yet only takes the new address. An answer at
\* its address lands from elsewhere (a twin's fetch, a batch, a write): the store keeps it, and a
\* hole bound there paints it. Each fetch it started lands (the network's step) with an answer, a
\* kept fallback, a failure or a refusal. A fetch the hole no longer waits on (it left, or was
\* re-minted) was called off with it, so its landing does nothing; and the hole's own answer that
\* lands after another landed at its address since it asked is older, and the store drops it. A
\* failure with nothing on screen and tries left waits for the page's try (runtime/hole-retries.ts),
\* then arms its schedule again (a revalidate, or a hole that had an answer, fetches again at once);
\* or the page gives it up (`retrying -> failed`). A failure or a refusal with an answer for its
\* address up rests, untold: the answer came, so the hole has not failed. One for an address it was
\* re-minted away from is an older call's (holes.md 5.8): its fetch here still owes an answer. Put
\* back with an answer for its address on screen, the hole repaints that answer; a paint of an old
\* address's answer never rests (moves to idle) a hole, and only an answer for its address does.
\* `MaxTries` is the policy's tries as one hole sees them; the page's shared budget, its batch of
\* waiting holes and the try a hole hands back are PageRetry.tla's. A refusal here is a final one (a
\* whole document, a redirect, a 403 for anything but another build): with nothing for its address
\* up it fails the hole, and is not held at the address once the hole heard it (frame-store.ts
\* `ensure`, #1752): the next ask there fetches. A 403 that names another build (`sig`, `shape`,
\* `foreign-key`) is asked once more (`region_other_build`, #1752), which this design leaves out. A
\* hole's failure, once final, is told (a coded message and `holeFailed`); a fetch called off tells
\* nothing.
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
Kinds == {"answered", "kept"}

\* The varies the page read before its hole's capability was minted, and those the hole's render
\* reads.
DocReads == {"page"}
HoleReads == {"page", "hole"}

Hole == INSTANCE Machine_core_region_machines_hole WITH state <- "idle", stopped <- FALSE
Answer == INSTANCE Machine_core_region_machines_hole_answer WITH state <- "none", stopped <- FALSE

VARIABLES dom, visit, addr, bound, hole, tries, again, answer, shown, landed, repaint, fetch, current,
          arrived, stored, told, stuck

vars == <<dom, visit, addr, bound, hole, tries, again, answer, shown, landed, repaint, fetch, current,
          arrived, stored, told, stuck>>

P == INSTANCE HolePromise

HoleMay(to) == to \in Hole!Steps[hole]
AnswerMay(to) == to \in Answer!Steps[answer]

\* An answer for the address the hole is at now is on screen. One for an address it was re-minted
\* away from is an older call's (holes.md 5.8): its fetch here still owes an answer.
AnsweredHere == answer # "none" /\ shown.addr = addr

\* A fetch: its state, the address and lifetime it is for, whether another answer landed at its
\* address since it asked, the view id it sends (`browser`: the browser's own; `page`: one the
\* stored page carries), and the `seen` its capability carries.
Unborn == [state |-> "unborn", addr |-> "none", visit |-> 0, beaten |-> FALSE, view |-> "browser",
           seen |-> DocReads]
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
    /\ repaint = FALSE
    /\ fetch = [f \in Fetches |-> Unborn]
    /\ current = 0
    /\ arrived = 0
    /\ stored = [a \in Addresses |-> "none"]
    /\ told = FALSE
    /\ stuck = FALSE

\* Every move of the hole and of its answer is along an arrow of its machine.
Arrows ==
    /\ hole' # hole => hole' \in Hole!Steps[hole]
    /\ answer' # answer => answer' \in Answer!Steps[answer]

\* What was told stays told while the hole stays failed, and goes when it leaves `failed`.
KeepsTold == told' = (hole' = "failed" /\ told)

\* A hole retrying with no try of the page's to wait for (`put_back_retry_lost`) stays so while it
\* stays retrying.
KeepsStuck == stuck' = (hole' = "retrying" /\ stuck)

\* An answer of `kind` for address `a` in lifetime `v` paints.
Paints(kind, a, v) ==
    /\ AnswerMay(kind)
    /\ answer' = kind
    /\ shown' = [addr |-> a, visit |-> v]
    /\ landed' = TRUE
    /\ repaint' = FALSE

\* The hole binds to address `a` in lifetime `v`: the store hands it the answer it holds there.
Handed(a, v) ==
    IF stored[a] # "none" THEN Paints(stored[a], a, v)
    ELSE landed' = FALSE /\ UNCHANGED <<answer, shown>>

\* A fetch may go out: not every fetch the sizes allow has started.
CanAsk == Cardinality(Started) < MaxFetches

\* A fetch of address `a` goes out in lifetime `v`, the hole's own.
Asks(a, v) ==
    /\ CanAsk
    /\ LET f == Cardinality(Started) + 1 IN
       /\ fetch' = [fetch EXCEPT ![f] =
                       [state |-> "out", addr |-> a, visit |-> v, beaten |-> FALSE,
                        view |-> IF Bug("view_in_capability") THEN "page" ELSE "browser",
                        seen |-> IF Bug("seen_dropped") THEN {} ELSE DocReads]]
       /\ current' = f

\* The app puts the hole on the page: a new lifetime. With no answer up, its schedule is armed;
\* with one, it binds to its address and is handed what the store holds there. Handed nothing, with
\* the answer up for an address it was re-minted away from, it fetches its address at once.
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
            /\ repaint' = FALSE
            /\ UNCHANGED <<bound, answer, shown, again, fetch, current>>
       ELSE /\ bound' = TRUE
            /\ Handed(addr, visit + 1)
            /\ IF stored[addr] = "none" /\ ~AnsweredHere
               THEN /\ HoleMay("fetching")
                    /\ hole' = "fetching"
                    /\ tries' = IF hole \in {"armed", "retrying"} THEN tries ELSE 0
                    /\ again' = FALSE
                    /\ Asks(addr, visit + 1)
                    /\ repaint' = (answer = "answered")
               ELSE /\ repaint' = FALSE
                    /\ UNCHANGED <<hole, tries, again, fetch, current>>
    /\ KeepsTold
    /\ KeepsStuck
    /\ UNCHANGED <<addr, arrived, stored>>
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
    /\ repaint' = FALSE
    /\ KeepsTold
    /\ KeepsStuck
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
            /\ Asks(addr, visit)
            /\ landed' = FALSE
            /\ UNCHANGED <<answer, shown, repaint>>
    /\ bound' = TRUE
    /\ told' = FALSE
    /\ stuck' = FALSE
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
               /\ Asks(a, visit)
               /\ Handed(a, visit)
               /\ told' = FALSE
          ELSE /\ landed' = FALSE
               /\ UNCHANGED <<hole, tries, again, fetch, current, answer, shown>>
               /\ KeepsTold
    /\ repaint' = FALSE
    /\ KeepsStuck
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
            /\ UNCHANGED <<hole, answer, shown, repaint>>
    /\ KeepsTold
    /\ KeepsStuck
    /\ UNCHANGED <<dom, visit, addr, bound, tries, again, current>>

App ==
    \/ Connects
    \/ Leaves
    \/ Fires
    \/ Remints
    \/ \E kind \in Kinds : Arrives(kind)

\* Fetch f lands. The hole's own (the fetch it waits on): an answer paints, unless another landed
\* at its address since it asked; a failure retries while nothing for its address is on screen and
\* it has tries left, rests with an answer for its address up, and fails once out of tries, told; a
\* refusal rests with an answer for its address up, else fails, told. Any other was called off:
\* nothing, told nothing, unless a bug paints it or tells it.
Lands(f, outcome) ==
    /\ fetch[f].state = "out"
    /\ fetch' = [fetch EXCEPT ![f].state = "landed"]
    /\ IF f = current
       THEN /\ current' = 0
            /\ CASE outcome \in Kinds ->
                      /\ IF fetch[f].beaten
                         THEN landed' = FALSE /\ UNCHANGED <<answer, shown, stored, repaint>>
                         ELSE /\ Paints(outcome, fetch[f].addr, fetch[f].visit)
                              /\ stored' = [stored EXCEPT ![fetch[f].addr] = outcome]
                      /\ hole' = "idle"
                      /\ KeepsTold
                      /\ UNCHANGED tries
                 [] outcome = "failed" ->
                      /\ LET last == tries + 1 >= MaxTries IN
                         IF AnsweredHere
                         THEN /\ hole' = IF Bug("retry_over_answer") THEN "retrying"
                                         ELSE "idle"
                              /\ IF Bug("fail_shows_fallback") /\ answer = "answered"
                                 THEN answer' = "kept" ELSE UNCHANGED answer
                              /\ UNCHANGED tries
                         ELSE IF ~last
                         THEN hole' = "retrying" /\ tries' = tries + 1 /\ UNCHANGED answer
                         ELSE hole' = "failed" /\ UNCHANGED <<tries, answer>>
                      /\ landed' = FALSE
                      /\ told' = (hole' = "failed" /\ ~Bug("fail_untold"))
                      /\ UNCHANGED <<shown, stored, repaint>>
                 [] outcome = "refused" ->
                      /\ hole' = IF AnsweredHere /\ ~Bug("refusal_fails_answer") THEN "idle"
                                 ELSE IF Bug("refused_keeps_fetching") THEN hole ELSE "failed"
                      /\ landed' = FALSE
                      /\ told' = (hole' = "failed")
                      /\ UNCHANGED <<tries, answer, shown, stored, repaint>>
       ELSE /\ UNCHANGED current
            /\ IF Bug("late_paints") /\ outcome = "answered"
               THEN /\ Paints(outcome, fetch[f].addr, fetch[f].visit)
                    /\ UNCHANGED <<hole, tries, stored>>
                    /\ KeepsTold
               ELSE /\ landed' = FALSE
                    /\ told' = IF Bug("stale_told") /\ outcome \in {"failed", "refused"}
                               THEN TRUE ELSE told
                    /\ UNCHANGED <<hole, tries, answer, shown, stored, repaint>>
    /\ UNCHANGED <<dom, visit, addr, bound, again, arrived>>
    /\ KeepsStuck
    /\ Arrows

\* The page gives it up while it waits for the page's try: failed, told.
GivenUp ==
    /\ hole = "retrying"
    /\ dom = "in"
    /\ ~stuck
    /\ ~Bug("retry_timer_lost")
    /\ HoleMay("failed")
    /\ hole' = "failed"
    /\ told' = ~Bug("fail_untold")
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, bound, tries, again, answer, shown, repaint, fetch, current,
                   arrived, stored, stuck>>

\* The page's try comes, its tries kept. A revalidate, or a hole that had an answer (its schedule
\* spent), fetches again at once; a hole that never had one arms its schedule again.
Retries ==
    /\ hole = "retrying"
    /\ dom = "in"
    /\ ~stuck
    /\ ~Bug("retry_timer_lost")
    /\ IF again \/ answer # "none"
       THEN /\ HoleMay("fetching")
            /\ CanAsk
            /\ IF ~again /\ Bug("put_back_retry_lost")
               THEN /\ stuck' = TRUE
                    /\ UNCHANGED <<hole, fetch, current>>
               ELSE /\ hole' = "fetching"
                    /\ Asks(addr, visit)
                    /\ stuck' = FALSE
       ELSE /\ HoleMay("armed")
            /\ hole' = "armed"
            /\ stuck' = FALSE
            /\ UNCHANGED <<fetch, current>>
    /\ landed' = FALSE
    /\ UNCHANGED <<dom, visit, addr, bound, tries, again, answer, shown, repaint, arrived, stored,
                   told>>

\* A put-back repaint of an old address's answer lands: it keeps what is on screen and does not fetch,
\* and it rests the hole only when an answer for the hole's own address is on screen (core.ts
\* #answered: the address check). A repaint of an old address's answer moves no failed or retrying
\* hole.
Repaints ==
    /\ repaint
    /\ repaint' = FALSE
    /\ landed' = FALSE
    /\ hole' = IF (AnsweredHere \/ Bug("repaint_ends_hole")) /\ hole \in {"armed", "retrying", "failed"}
               THEN "idle" ELSE hole
    /\ UNCHANGED <<dom, visit, addr, bound, tries, again, answer, shown, fetch, current, arrived,
                   stored>>
    /\ KeepsTold
    /\ KeepsStuck
    /\ Arrows

\* What is owed: a hole on the page that waits on its own fetch or the page's try gets on (its fetch
\* lands, the page tries or gives it up), a pending put-back repaint lands, and each fetch it no
\* longer waits on lands.
Owers == {<<"fetch", f>> : f \in Fetches} \cup {<<"hole", 0>>} \cup {<<"repaint", 0>>}
Busy(o) == IF o[1] = "hole" THEN dom = "in" /\ hole \in {"fetching", "retrying"}
           ELSE IF o[1] = "repaint" THEN repaint
           ELSE fetch[o[2]].state = "out" /\ o[2] # current
OwnLands == current # 0 /\ \E outcome \in Kinds \cup {"failed", "refused"} : Lands(current, outcome)
OwedBy(o) ==
    \/ o[1] = "hole" /\ (Retries \/ GivenUp \/ OwnLands)
    \/ o[1] = "repaint" /\ Repaints
    \/ o[1] = "fetch" /\ o[2] # current /\ \E outcome \in Kinds \cup {"failed", "refused"} :
                                             Lands(o[2], outcome)

ForIt == [][shown' # shown =>
              P!ForIt(TRUE, shown'.addr, shown'.visit, addr', visit')]_vars
RestsOnlyForItsAddress == [][P!RestsOnlyForItsAddress(dom' = "in",
                                                    hole \in {"armed", "retrying", "failed"} /\ hole' = "idle",
                                                    answer' # "none" /\ shown'.addr = addr')]_vars
OnlyAnAnswerChangesIt == [][P!OnlyAnAnswerChangesIt(answer' # answer, landed')]_vars
NoRetryOverAnswer == P!NoRetryOverAnswer(hole = "retrying", AnsweredHere)
LeftAtRest == P!LeftAtRest(dom = "out", hole = "idle")
FailureTold == P!FailureTold(hole = "failed", told)
FailsOnlyUnanswered == P!FailsOnlyUnanswered(hole = "failed", AnsweredHere)
ToldOnlyItsOwn == [][P!ToldOnlyItsOwn(~told /\ told', hole' = "failed")]_vars
\* What the server counts of a fetch it answered as a view: the view id it sent, and the hole's
\* reads less the `seen` its capability carried.
ViewPerVisitor == \A f \in Fetches : fetch[f].state # "unborn" => P!ViewPerVisitor(fetch[f].view = "page")
SeenDedupes ==
    \A f \in Fetches : fetch[f].state # "unborn" => P!SeenDedupes(HoleReads \ fetch[f].seen, DocReads)
Settles == ~P!Settles(dom = "in" /\ hole \in {"fetching", "retrying"})
               ~> P!Settles(dom = "in" /\ hole \in {"fetching", "retrying"})
====

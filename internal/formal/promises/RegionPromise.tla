---- MODULE RegionPromise ----
\* What a region owes the page, from internal/notes/flows/region-wake.md, internal/notes/DESIGN.md
\* and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* region-wake.md, the guiding rule: "A region that left the page wakes nothing." And "every wait
\* inside `waking` checks it is still this visit and the region is still on the page": an island is
\* live only in the lifetime it woke in, while that lifetime is on the page.
LiveInItsVisit(live, woke_in, now, on_page) == live => (woke_in = now /\ on_page)

\* region-wake.md: "An island wakes once, on its schedule or a visitor's first touch", and 4.3 "One
\* region, one wake": a lifetime mounts its island at most once.
WakesOnce(mounts) == mounts <= 1

\* region-wake.md, "Teardown: the region leaves the page (removed, or moved and put back)", and
\* the region-life machine's note: "a move, out and back in one task, is no removal": one lifetime
\* ends once.
EndsOnce(ends) == ends <= 1

\* region-wake.md: "any -> cold: teardown, the region left the page: its schedules and capture go
\* with the visit", and 4.5: the visit's scope closes, so what was in flight mounts nothing. A
\* region off the page, its teardown done, is at rest: detached, cold, nothing mounted, nothing in
\* flight.
LeftAtRest(left, detached, cold, live, running) == left => (detached /\ cold /\ ~live /\ ~running)

\* region-wake.md, failed: "hydrating threw ... The error is said with its code." (4.4) AGENTS.md:
\* "Every failure is either handled with a reason or reported with a message code."
FailureSaid(failed, said) == failed => said

\* AGENTS.md: "A wait never hangs." region-wake.md: waking ends in awake, failed or cold: a wake
\* settles.
WakeSettles(waking) == ~waking
====

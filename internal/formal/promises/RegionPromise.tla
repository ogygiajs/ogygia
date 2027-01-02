---- MODULE RegionPromise ----
\* What a region owes the page, from internal/notes/flows/region-wake.md, the JSDoc of the region
\* machines (packages/core/src/runtime/region-machines.ts), the plugin docs and AGENTS.md, with no
\* mechanism.
EXTENDS Prelude

\* region-wake.md, the guiding rule: "A region that left the page wakes nothing." And "every wait
\* inside `waking` checks it is still this visit and the region is still on the page": an island is
\* live only in the lifetime it woke in, while that lifetime is on the page.
LiveInItsVisit(live, woke_in, now, on_page) == live => (woke_in = now /\ on_page)

\* region-wake.md: "An island wakes once, on its schedule or a visitor's first touch", and 4.3 "One
\* region, one wake": a lifetime mounts its island at most once.
WakesOnce(mounts) == mounts <= 1

\* The region-life machine's JSDoc: `detached` is "after it left the page (its lifetime closed)",
\* and "a move, out and back in one task, is no removal": one lifetime ends once.
EndsOnce(ends) == ends <= 1

\* region-wake.md: "leaving `armed` (the wake fired, or the region left) drops all of them", and
\* 4.5: "The region is removed: teardown, `waking → cold`. The visit's scope closes", so what was
\* in flight mounts nothing. A
\* region off the page, its teardown done, is at rest: detached, cold, nothing mounted, nothing in
\* flight. A download already out goes on without it, and keeps its place of the downloads line, and
\* that place alone, until it is done (load-scheduler.ts `LoadSlot`: "a `release` to call when the
\* download is done").
LeftAtRest(left, detached, cold, live, running) == left => (detached /\ cold /\ ~live /\ ~running)

\* region-wake.md 4.4: "Hydrating throws: `waking → failed {error}`. The error is said with its
\* code." AGENTS.md: "Every failure is handled with a reason or reported with a message code."
\* Once the runtime is done with it, every failure of the app's code (a module that
\* throws, a component, its first effects or a later render that throws) is said, a STALE one too.
FailureSaid(failed, settled, said) == (failed /\ settled) => said

\* The wake machine's JSDoc, `failed`: "hydrating threw, its code could not load ... or its code's
\* tries ran out ... or, awake, a later render threw". The changeset of #2376: "An island ...
\* whose first `$effect` or `onMount` throws ... now fails its own wake". A lifetime whose island's code failed (its
\* module, its component, its first effects, a later render) rests in `failed`, never quietly
\* `cold` or `awake`.
FailureShows(failed, settled, in_failed) == (failed /\ settled) => in_failed

\* `region_rerender_failed`: a region that "threw while it rendered after it woke, so it is taken
\* down"; its `/e` page: "the region is taken down". A region whose wake failed holds no island.
FailedHoldsNothing(failed, live) == failed => ~live

\* The wake machine's JSDoc, `failed`: "or its code's tries ran out, and its server markup stays
\* as it is". And region-wake.md 4.4: "the held click is replayed onto the server markup,
\* which still works as plain HTML". A lifetime that failed before its island went live shows the
\* server's markup. (A first effect or a later render that throws takes the island down: its
\* markup goes, #2376.)
FailedKeepsMarkup(failed_before_live, settled, shows_server) ==
    (failed_before_live /\ settled) => shows_server

\* region-wake.md 4.5: a visit that is over "mounts nothing", and the guiding rule: "A region that
\* left the page wakes nothing." An island is made live only while its region is on the page.
MountsOnPage(made_live, on_page) == made_live => on_page

\* The plugin docs (18-core/05-client): "`regionMount` fires when a region begins waking (or when a
\* live region mounts), and every `regionMount` is guaranteed to be paired with exactly one
\* `regionUnmount`": a wake failed, ended with no island, or torn down. While a wake is under way
\* (waking or awake) one mount is owed its unmount; else none.
MountsPaired(under_way, owed) == owed = IF under_way THEN 1 ELSE 0

\* AGENTS.md: "A wait never hangs." region-wake.md: waking ends in awake, failed or cold: a wake
\* settles.
WakeSettles(waking) == ~waking
====

---- MODULE TurnPromise ----
\* What the hydration turns owe the regions, from the devtools docs' page load (13-devtools),
\* internal/notes/flows/region-wake.md and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* The devtools docs, waiting for its turn: "islands hydrate one per task".
OnePerTask(given) == Cardinality(given) <= 1

\* The devtools docs: "islands hydrate one per task (prioritizing those in view)": a turn goes to a
\* region out of the viewport only when no region in it waits.
ViewportFirst(to_rest, viewport_waiting) == to_rest => ~viewport_waiting

\* region-wake.md: "A region that left the page wakes nothing", and 4.5: the region left, so what
\* it waited for finds the visit gone: a region off the page holds no turn.
LeftHoldsNoTurn(left, waiting) == left => ~waiting

\* AGENTS.md: "A wait never hangs." A turn asked for is given, or handed back with its region.
Served(waiting) == ~waiting
====

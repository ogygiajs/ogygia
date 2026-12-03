---- MODULE HolePromise ----
\* What a hole owes the page, from internal/notes/flows/holes.md and internal/notes/DESIGN.md, with
\* no mechanism.
EXTENDS Prelude

\* holes.md, the guiding rule: "A hole shows its fallback until an answer for it lands, and only an
\* answer for it." 5.8: an old address's answer, "landing later, is for a call this hole no longer
\* is: it never paints"; 4.5 of region-wake.md: what a visit started that lands after it is over
\* finds the visit gone. An answer painted is one for the address the hole is at, in its lifetime.
ForIt(painted, for_addr, for_visit, addr, visit) == painted => (for_addr = addr /\ for_visit = visit)

\* holes.md: "Its own fetch retrying, failing or being called off never takes away an answer already
\* on screen": what is on screen changes only when an answer lands.
OnlyAnAnswerChangesIt(changed, landed) == changed => landed

\* holes.md: "an answer that lands from anywhere ends the hole's own waiting (a retry it waited for is
\* called off)" and "a failed fetch only retries while nothing is on screen".
NoRetryOverAnswer(retrying, answered) == retrying => ~answered

\* holes.md: "a hole that leaves the page drops its schedules, its retry, and its place in a shared
\* fetch"; the fetch table: "any -> idle: teardown, the region left the page".
LeftAtRest(left, idle) == left => idle

\* holes.md, the fetch: a hole's own fetch ends answered, failed or idle; "every hole ends answered,
\* fallen back, or stale" (AGENTS.md: "A wait never hangs").
Settles(waiting) == ~waiting
====

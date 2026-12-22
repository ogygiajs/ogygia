---- MODULE HolePromise ----
\* What a hole owes the page, from internal/notes/flows/holes.md and AGENTS.md, with no mechanism.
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
\* fetch"; 5.5: "its teardown moves it to `idle`".
LeftAtRest(left, idle) == left => idle

\* holes.md 5.4: "A twin that asks later gets the same refusal from the address without a fetch":
\* no fetch goes to an address that refused.
RefusalStays(at_refused) == ~at_refused

\* AGENTS.md: "Every failure is handled with a reason or reported with a message code." A
\* hole that failed (out of tries, or refused) has said so.
FailureTold(failed, told) == failed => told

\* holes.md 5.7: a failure that lands after the hole left "finds the visit gone and does nothing:
\* no retry, no message". A message is only ever for the hole's own failure.
ToldOnlyItsOwn(tells, failed) == tells => failed

\* Views: "No view id is in a hole's capability: the browser sends its own, so two visitors served
\* one stored page never share one." A view id a hole's fetch sends is never one the page's HTML
\* holds.
ViewPerVisitor(from_page) == ~from_page

\* Views: "A hole counts only the varies its document did not: a name its capability's `seen`
\* carries is not counted again by its hole." What a hole's view counts holds none of the names its
\* capability's `seen` carries: the document's reads by the hole's mint (a name read after it, or
\* past `seen`'s cap, is counted twice, never lost: the core docs' views page).
SeenDedupes(counted, document_read) == counted \cap document_read = {}

\* AGENTS.md: "A wait never hangs." holes.md, the fetch: a hole's own fetch ends answered, failed
\* or idle.
Settles(waiting) == ~waiting
====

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

\* holes.md: "an answer for its address that lands from anywhere ends the hole's own waiting (a retry
\* it waited for is called off)" and "a failed fetch only retries while nothing for its address is on
\* screen".
NoRetryOverAnswer(retrying, answered) == retrying => ~answered

\* holes.md: "a hole that leaves the page drops its schedules, its retry, and its place in a shared
\* fetch"; 5.5: "its teardown moves it to `idle`".
LeftAtRest(left, idle) == left => idle

\* holes.md 5.4: a refusal nobody heard yet "waits there, and the hole that asks later is refused
\* too, without a fetch": no fetch goes to an address whose refusal waits there.
RefusalStays(at_refused) == ~at_refused

\* holes.md 5.10: an old address's answer is not one for where the hole is now. A hole on the page
\* rests only on an answer for its own address: a put-back repaint of an old address's answer
\* never moves a failed or retrying hole to idle (#3060).
RestsOnlyForItsAddress(on_page, rested, answered) == (on_page /\ rested) => answered

\* AGENTS.md: "Every failure is handled with a reason or reported with a message code." A
\* hole that failed (out of tries, or refused) has said so.
FailureTold(failed, told) == failed => told

\* holes.md 5.3: with an answer for its address up, a fetch that fails goes `fetching -> idle`. The
\* `holeFailed` hook's docs: "A server island failed to answer and will not be retried". A hole that
\* failed has no answer for its address on screen (5.10: an older address's answer is not one).
FailsOnlyUnanswered(failed, answered) == failed => ~answered

\* holes.md 5.7: a failure that lands after the hole left "finds the visit gone and does nothing:
\* no retry, no message". A message is only ever for the hole's own failure.
ToldOnlyItsOwn(tells, failed) == tells => failed

\* Views: "View IDs are never embedded in HTML or in signed server island URLs. Because each browser
\* generates and sends its own ID, two visitors receiving the same cached page never share a view
\* ID." A view id a hole's fetch sends is never one the page's HTML holds.
ViewPerVisitor(from_page) == ~from_page

\* Views: "The server island skips counting any vary present in `seen`." What a hole's view counts
\* holds none of the names its capability's `seen` carries: the document's reads by the hole's mint
\* (a name read after it, or past `seen`'s cap, is counted twice, never lost: the core docs' views
\* page).
SeenDedupes(counted, document_read) == counted \cap document_read = {}

\* AGENTS.md: "A wait never hangs." holes.md, the fetch: a hole's own fetch ends answered, failed
\* or idle.
Settles(waiting) == ~waiting
====

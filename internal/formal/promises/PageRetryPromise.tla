---- MODULE PageRetryPromise ----
\* What a page's retries owe its failed holes, from internal/notes/flows/holes.md (retrying) and the
\* page's retries as #2394 states them (runtime/hole-retries.ts, the `page-retry` machine), with no
\* mechanism.
EXTENDS Prelude

\* #2394: "Each page try (not each hole) spends one; a try that got its answer, or sent nothing, is
\* given back, so the budget caps only the tries sent to a server that keeps failing." A try whose
\* every hole left the page before any failed, its ask out or not, is given back too. The budget
\* the page holds spent is the tries that failed, and the one out.
BudgetOnlyForFailed(spent, failed, out) == spent = failed + (IF out THEN 1 ELSE 0)

\* #2394: "A try counts only once its request starts. A hole the try went to that sends nothing for
\* it hands the try back at once: no try is counted, and the next waiting hole is tried." So does a
\* hole the try went to that leaves the page, though its request had started: when no hole of the
\* try failed, the try is not counted. The tries the page counts are the ones that failed since it
\* was last calm, and the one out.
CountsOnlyWhatWasSent(counted, failed, out) == counted = failed + (IF out THEN 1 ELSE 0)

\* holes.md, retrying: a hole waits "for the page's one try ... and goes to failed if the page gives
\* them up"; #2394: "every waiting hole is given up together", and "the try's answer lets every
\* waiting hole ask". Once the page is calm again, no hole is left waiting.
LetGoTogether(calm, any_waiting) == calm => ~any_waiting

\* AGENTS.md: "A wait never hangs." A hole that waits for the page's try asks, is given up, or
\* leaves.
Settles(waiting) == ~waiting
====

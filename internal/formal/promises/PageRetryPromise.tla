---- MODULE PageRetryPromise ----
\* What a page's retries owe its failed holes, from internal/notes/flows/holes.md (retrying), the
\* changelog of #2394 and the JSDoc of the page's retries (packages/core/src/runtime/hole-retries.ts,
\* the `page-retry` machine), with no mechanism.
EXTENDS Prelude

\* The changelog of #2394: "A page's failing regions share one retry budget, so ten regions failing
\* for good send at most twelve requests instead of thirty, while regions in a short server blip all
\* still fill." The page's retries: a try whose holes send nothing for it "is handed back, not
\* spent". The budget caps only the tries sent to a server that keeps failing. A try whose
\* every hole left the page before any failed, its ask out or not, is given back too. The budget
\* the page holds spent is the tries that failed, and the one out.
BudgetOnlyForFailed(spent, failed, out) == spent = failed + (IF out THEN 1 ELSE 0)

\* The page's retries, of a hole the try went to that sends nothing for it: "when no hole of the try
\* sent one, the try is handed back, not spent, and the next waiting hole is tried at once". So does a
\* hole the try went to that leaves the page, though its request had started: when no hole of the
\* try failed, the try is not counted. The tries the page counts are the ones that failed since it
\* was last calm, and the one out.
CountsOnlyWhatWasSent(counted, failed, out) == counted = failed + (IF out THEN 1 ELSE 0)

\* holes.md 5.1: a hole whose fetch failed "waits in the page's retries". The page's retries: "Its
\* answer lets every waiting hole ask", and a try the policy's tries or the budget refuse "gives every
\* waiting hole up". The changelog of #2394: "its regions ask again together". Once the page is
\* calm again, no hole is left waiting.
LetGoTogether(calm, any_waiting) == calm => ~any_waiting

\* AGENTS.md: "A wait never hangs." A hole that waits for the page's try asks, is given up, or
\* leaves.
Settles(waiting) == ~waiting
====

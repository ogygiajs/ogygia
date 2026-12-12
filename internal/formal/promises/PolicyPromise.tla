---- MODULE PolicyPromise ----
\* What tries run under a policy owe their caller, from packages/machine/README.md and the JSDoc of
\* packages/machine/src/policy.ts, with no mechanism.
EXTENDS Prelude

\* backoff: "The wait before each try after the first, in ms: a list (the wait before the second
\* try, the third, …; its last one repeats)". README: "`backoff` is a list of waits (the last
\* repeats)". The wait before try n + 1, once try n failed.
Wait(backoff, n) == backoff[IF n < Len(backoff) THEN n ELSE Len(backoff)]

\* under_policy: "after a try fails, the next one after the policy's wait (at once when it is 0: no
\* timer, the same turn of the loop)".
WaitedBefore(waited, backoff, n) == waited = Wait(backoff, n)

\* attempts: "Tries in all, the first one included".
AtMost(tries, attempts) == tries <= attempts

\* deadline: "The most time all the tries may take, in ms from the first: a try still out then is
\* aborted, and none starts after it."
\* `at < deadline` is stricter than the quote: a try may not start at the deadline either. It
\* matches the code, which ends early when the next try could only start at or past it (`>=`).
BeforeDeadline(at, deadline) == at < deadline

\* The same line, and under_policy: "`signal` (the caller's) ends it early: the try out is aborted
\* and it answers `STALE`. Each try's signal aborts with either."
Aborted(aborted, cut) == cut => aborted

\* The same line: "it answers `STALE`".
LeftStale(left, answer) == left => answer = "stale"

\* under_policy: "its answer once a try gives one; ... the last try's error once the tries run out,
\* or a `TimeoutError` (`out_of_time`) once the deadline passes". Out of time: the deadline came,
\* or the next try could only start at or past it ("none starts after it").
Answer(answer, landed, tried_all, left, out_of_time) ==
    CASE answer = "value" -> landed
      [] answer = "error" -> tried_all
      [] answer = "timeout" -> out_of_time
      [] answer = "stale" -> left
      [] OTHER -> FALSE

\* The same line: the tries answer.
Settled(answer) == answer # "none"
====

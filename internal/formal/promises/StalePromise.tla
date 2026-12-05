---- MODULE StalePromise ----
\* What a wait owes its caller, from packages/machine/README.md and AGENTS.md, with no mechanism.
EXTENDS Prelude

\* "Waits that never hang. wait() settles with STALE as soon as the state it waits for can no
\* longer be reached." / AGENTS.md: "A wait never hangs. If what it waits for can no longer happen,
\* it settles with STALE." A wait still out is one whose state can still come.
CanStillCome(stopped, kind, ahead) == ~stopped /\ kind \in ahead

\* wait(kind): "The next time it is in kind": a wait that settles with a state settles with the
\* state it waited for.
ValueIsItsState(got, kind) == got = kind

\* "or STALE once kind cannot be reached": never sooner.
StaleOnlyWhenOut(stopped, kind, here, ahead) == stopped \/ (kind # here /\ kind \notin ahead)

\* "A stale part makes the whole wait stale. A wait gives STALE when what it waited on is STALE, or
\* an array with STALE among its items."
NoStalePart(parts) == \A p \in DOMAIN parts : parts[p] = "value"

\* scope.task(work): "STALE once the scope closed, even when the work never finishes."
SettledOnceClosed(open, result) == open \/ result # "pending"

\* "A wait gives STALE when what it waited on is STALE, or an array with STALE among its items":
\* a wait on parts that all settled settles, with a value or STALE.
PartsSettled(parts, result) == \A p \in DOMAIN parts : parts[p] # "pending"
Settled(parts, result) == result # "pending"

\* "Work that cannot land late": an answer is given only while its scope is open.
NoLateAnswer(open) == open
====

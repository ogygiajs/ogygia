---- MODULE BatchAskPromise ----
\* What a request's reads owe the adapters that decide them, from the flags docs' adapters page
\* (`15-flags`) and the JSDoc of `RemoteDecide` and `LocalDecide` (packages/flags/src/types.ts),
\* with no mechanism. A read asks each adapter that handles its flag; a remote adapter is asked in
\* batches, one call per tick, under the chain's budget; a local one answers at once.
EXTENDS Prelude

\* "Reads in one tick share one call per adapter." A batch of queries is asked in one call at most.
OneCallPerTick(calls) == calls <= 1

\* "Queries arriving while a batch is already in flight queue for the next batch so nothing is
\* dropped." A read answered by a remote adapter was in a call that adapter was asked.
NoLostQuery(answered_by_adapter, asked) == answered_by_adapter => asked

\* "Once that budget is exhausted, no further remote adapters are queried for that request." No call
\* goes out after the budget is spent.
BudgetStops(called_after_spent) == ~called_after_spent

\* "A call still out when the request ends is aborted, and its answer decides nothing." Nothing is
\* decided once the chain ended.
StaleOnEnd(decided_after_end) == ~decided_after_end

\* "An adapter whose `handles` excludes a flag is skipped before anything is resolved for it." No
\* context is resolved for a query no adapter handles.
HandlesFirst(resolved_unhandled) == resolved_unhandled = 0

\* "A local adapter has no I/O: it is never skipped by the budget, has no timeout and waits for no
\* tick." A read a local adapter answers never waits.
LocalNoTick(waiting) == ~waiting

\* "A read never rejects" and "a wait never hangs": a read that waits on a batch is answered or
\* goes stale.
Settled(waiting) == ~waiting
====

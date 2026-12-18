---- MODULE QueueRulesPromise ----
\* What a queue whose line has more rules than "first come" owes its jobs, from
\* packages/machine/README.md ("Lines with more rules") and the JSDoc of packages/machine/src/queue.ts,
\* with no mechanism.
EXTENDS Prelude

\* `priority(job)`: "The higher starts first; ties keep the order pushed. Read for every waiting job
\* at the start of each pass.": a job k that could start comes ahead of job j when its priority is
\* higher, or the same and it was pushed first.
Ahead(rank_k, rank_j, pushed_first) == rank_k > rank_j \/ (rank_k = rank_j /\ pushed_first)

\* `ready(job)`: "A job that is not ready is passed over, and the jobs behind it still start.": a job
\* that starts was ready.
PassedOver(starts, ready) == starts => ready

\* "the jobs behind it still start": a ready job that waits behind one that is passed over does not
\* wait on: it starts (or hears it never will), the one ahead is made ready, or a rule that threw
\* ended the drain ("A rule that throws (`priority`, `ready`, `holds`) ends the drain"). A drain
\* already ended when the job waits owes it nothing, so the end this waits for is a new one.
WaitsBehind(st, ready, ahead_passed_over, ended) ==
    st = "waiting" /\ ready /\ ahead_passed_over /\ ~ended
WaitsNoMore(st, ready, ahead_passed_over, ended) ==
    ~(st = "waiting" /\ ready /\ ahead_passed_over) \/ ended

\* `windows: [{ max, holds }]`: "Caps beside `max`, each over the jobs it `holds`."
WithinWindow(held, max) == held <= max

\* `windows: [{ max, holds }]`: "A job is counted in its windows from its start until its place is
\* released (once).": the window's count is the started jobs it holds that still hold their place.
WindowCounted(counted, held) == counted = held

\* `holding` (queue.ts JSDoc): "Started jobs holding a place, not yet released."
HoldingCounted(holding, holders) == holding = holders

\* `budget: { ms: 0 }`: "A step per start.": at most one job starts in a step. Not quoted, a fact of
\* the code (the drain yields between starts): no job starts while another's start runs.
StepPerStart(start_running, starts) == starts <= IF start_running THEN 0 ELSE 1

\* `budget.defer`: "A drain begins with a yield: no job starts in the step that pushed it"
DeferredStart(pushed, starts) == pushed => starts = 0

\* `budget: { ms: 0 }`: "A step posts the steps for the other free places (up to the jobs waiting)
\* together, then starts its job": the steps to come cover every free place but its own.
PostsOtherPlaces(posted, waiting, free) ==
    posted >= (IF waiting < free THEN waiting ELSE free) - 1

\* "A drain never stalls.": a drain that yielded has its resume to come.
DrainGoesOn(yielded, resume_to_come) == yielded => resume_to_come

\* "A rule that throws (`priority`, `ready`, `holds`) ends the drain and throws to whoever woke it;
\* the next push, release or `recheck()` drains again.": after a rule ended the drain, a push, a
\* release or a recheck that finds jobs waiting begins a drain: the drain yields.
DrainsAgain(drain_ended, call, jobs_wait, yielded) == (drain_ended /\ call /\ jobs_wait) => yielded

\* "A `yield` that throws is reported": once per throw.
YieldThrowReported(thrown, said) == said = thrown
====

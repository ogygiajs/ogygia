---- MODULE QueueRulesPromise ----
\* What a queue whose line has more rules than "first come" owes its jobs, from
\* packages/machine/README.md ("Lines with more rules"), with no mechanism.
EXTENDS Prelude

\* `priority(job)`: "The higher starts first; ties keep the order pushed. Read for every waiting job
\* at the start of each pass.": a job k that could start comes ahead of job j when its priority is
\* higher, or the same and it was pushed first.
Ahead(rank_k, rank_j, pushed_first) == rank_k > rank_j \/ (rank_k = rank_j /\ pushed_first)

\* `ready(job)`: "A job that is not ready is passed over, and the jobs behind it still start.": a job
\* that starts was ready.
PassedOver(starts, ready) == starts => ready

\* "A job that is not ready is passed over, and the jobs behind it still start.": a ready job that
\* waits starts, or a rule that threw ended the drain ("A rule that throws (`priority`, `ready`,
\* `holds`) ends the drain"), or it hears it never will.
WaitsReady(st, ready, ended) == st = "waiting" /\ ready
StartsOrDrainEnded(st, ready, ended) == st \in {"started", "released", "threw", "stale"} \/ ended

\* `windows: [{ max, holds }]`: "Caps beside `max`, each over the jobs it `holds`."
WithinWindow(held, max) == held <= max

\* `holding`: "Started jobs holding a place, not yet released."
HoldingCounted(holding, holders) == holding = holders

\* `budget: { ms: 0 }`: "A step per start.": no job starts in a step where another job's start runs,
\* and at most one starts in a step.
StepPerStart(start_running, starts) == starts <= IF start_running THEN 0 ELSE 1

\* `budget.defer`: "A drain begins with a yield: no job starts in the step that pushed it"
DeferredStart(pushed, starts) == pushed => starts = 0

\* `budget: { ms: 0 }`: "A step posts the steps for the other free places (up to the jobs waiting)
\* together, then starts its job": the steps to come cover every free place but its own.
PostsOtherPlaces(posted, waiting, free) ==
    posted >= (IF waiting < free THEN waiting ELSE free) - 1

\* "A drain never stalls.": a drain that yielded has its resume to come, and a drain that runs is
\* inside a job's start.
DrainGoesOn(yielded, resume_to_come, running, in_start) ==
    /\ yielded => resume_to_come
    /\ running => in_start

\* "A `yield` that throws is reported": once per throw.
YieldThrowReported(thrown, said) == said = thrown
====

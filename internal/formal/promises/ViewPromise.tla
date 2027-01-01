---- MODULE ViewPromise ----
\* What views owe the exposures an experiment counts, from the core docs' views page (`18-core`),
\* the flags docs' exposures page (`15-flags`), the postrender docs' log ingestion page
\* (`12-postrender`) and the JSDoc of packages/core/src/server/view.ts (`VIEW`, `views.ingest`), with
\* no mechanism. An edge hit never reaches origin, so the CDN's log is its only witness; origin
\* counts every request it serves.
EXTENDS Prelude

\* "An edge hit whose log record is delivered is exposed once, with only the varies origin
\* recomputed equal." A delivered record of a visitor's view is exposed exactly once when origin
\* recomputed the value it was served with, and never with any other value.
EdgeHitExposed(times, view, delivered, equal, recomputed) ==
    /\ times = IF view /\ delivered /\ equal THEN 1 ELSE 0
    /\ times > 0 => recomputed

\* "A record the CDN dropped is counted and said with `view_record_lost`, never a silent zero."
LossSaid(said, losses) == said = losses

\* "A crawler or monitor is bucketed like anyone, and its views are never exposures."
BotNotExposed(bot) == ~bot

\* "A request is exposed once, whether the edge or origin served it." "A CDN subrequest is never a
\* view." Each part of a request has one exposure id, and no two share one.
EdgeAndOriginOnce(same_view, same_id) == same_view <=> same_id

\* "No request reaches the ingest: edge hits come only from the CDN's logs."
IngestOnlyFromLogs(from_request) == ~from_request
====

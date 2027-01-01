---- MODULE PeerEndpointPromise ----
\* What a hole of this app's that forwards to one of a peer's own region endpoints owes the visitor
\* and the app, from the federation docs' Remote regions (Nested server islands, Failures) and
\* Caching and failover pages, the JSDoc of the peer handle's `endpoint`
\* (packages/federation/src/peer.ts), the request's owner (packages/core/src/plugin/request-scope.ts)
\* and AGENTS.md, with no mechanism. The browser asks this app's hole; the app asks the peer's URL on
\* the peer's origins and answers what it got.
EXTENDS Prelude

\* Remote regions: "If the peer's hole URL has expired, the peer renews it once." An origin is asked
\* at most twice, and twice only when it answered that the URL expired.
RenewedOnce(asks, expired) == asks <= 2 /\ (asks = 2 => expired)

\* Caching and failover: "try the first origin and fail over to the next whenever an attempt gets no
\* response, times out, or returns a 500 or higher status. Any status below 500, including 404, is
\* treated as a valid response". `ended` is how an origin's ask ended; `has_next`, whether an origin
\* comes after it; `next_asked`, whether that one was asked.
MovesOn(ended) == ended \in {"none", "s500", "cut"}
FailsOver(ended, has_next, next_asked) == has_next => (next_asked <=> MovesOn(ended))

\* The endpoint's JSDoc: the answer as this app serves it, "`204` (keep the fallback), or null when
\* the answer is not the region's (a redirect, an error status, no answer): the hole says so and the
\* fallback stands." Remote regions, Failures: "The hole responds with the error status, keeps the
\* placeholder visible". The hole's answer, by how the last origin asked ended.
AnswerOf(last) ==
    CASE last = "whole" -> "html"
      [] last = "s204" -> "keep"
      [] OTHER -> "failed"
AnswersAsSaid(answered, result, last) == answered => result = AnswerOf(last)

\* AGENTS.md: "Every listener, timer, observer and fetch has an owner." The request's
\* owner: "the timers, streams, readers and fetches the request starts are its, and go when it
\* ends." Once the visitor left, nothing the hole asked is still out.
GoneWithRequest(left, out) == left => ~out

\* The same lines: once the hole answered, every answer the peer sent was read or let go.
Released(answered, loose) == answered => loose = 0

\* The Failures table: the hole answers, and "lets the runtime retry later".
Asked(asked, result) == asked /\ result = "none"
Answered(asked, result) == asked => result # "none"
====

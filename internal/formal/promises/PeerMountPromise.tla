---- MODULE PeerMountPromise ----
\* What a peer's page reads owe the app that mounts the peer, from the federation docs' Caching and
\* failover, Mounting apps and Cross-app thaw pages and the JSDoc of the peer handle
\* (packages/federation/src/peer.ts), with no mechanism. A read asks the peer for a page document:
\* it is answered from the peer's document cache, or waits on a call to the peer, and the mount
\* shows what came back.
EXTENDS Prelude

\* Caching and failover: "Concurrent requests that miss on the same cache entry share a single
\* outbound call to the peer". A read that finds a call out for its page starts no other.
SharesOneCall(found_out, started) == found_out => ~started

\* Caching and failover: "If all waiting requests abort before the peer responds, the outbound call
\* is cancelled." A read's call that is out has a request still waiting on it.
CancelledWhenAllLeft(out, waiting) == out => waiting # {}

\* Caching and failover: "Only responses with a status code under 400 and no redirect." What the
\* cache keeps is the peer's own document, answered with a status under 400 and no redirect: never
\* its error page, a redirect, or a failure.
KeptIsGood(kept, answer) == kept => answer = "ok"

\* Timeouts: "Cached hits return immediately without waiting." A read that finds a copy it may serve
\* (kept, and its ttl not run out) is answered with it at once.
CachedNeverWaits(found_kept, answered) == found_kept => answered

\* Caching and failover: "an entry that is exactly `ttl` milliseconds old is treated as expired", and
\* "Entries leave the cache when they expire". A read answered from a copy is never answered from one
\* whose ttl ran out: it waits on a call, as on a miss.
ByAge(served, expired) == served => ~expired

\* Caching and failover: "A read will never return stale data from before an invalidation that landed
\* while it was in flight. If a thaw notice or a `POST` arrives while a fetch is pending, the
\* in-flight fetch is discarded and waiting reads re-fetch fresh data." The peer handle's JSDoc:
\* "nothing read while it was out is kept past its end (#331)". Cross-app thaw: "evicts matching
\* cached documents from that peer". A page a read is answered with is no older than the newest
\* change the app had heard of (a notice taken, a POST ended) as it answered.
NeverFromBefore(version, heard) == version >= heard

\* The peer handle's JSDoc: "Thaw: evict the kept documents carrying any of these tags". Caching
\* and failover: "a thaw discards all in-flight fetches in the store, not only those matching the
\* specific tags in the notice." A notice that names none of a page's tags leaves its copy kept (a
\* call out for the page is let go all the same, and read again: that is no drop of what is kept).
OtherTagsStay(dropped) == ~dropped

\* Cross-app thaw: "Each notice is applied at most once: any duplicate with the same `id` arriving
\* within 10 minutes returns" deduped. A copy of a notice already taken drops nothing.
CopyAppliedOnce(dropped) == ~dropped

\* Caching and failover: "try the first origin and fail over to the next whenever an attempt gets no
\* response, times out, or returns a 500 or higher status. Any status below 500, including 404, is
\* treated as a valid response". A call fails only once it has asked every origin.
FailsOver(failed, asked, origins) == failed => asked = origins

\* Caching and failover: "`POST` requests always go exclusively to the first origin, avoiding the
\* risk of applying a form mutation twice if the first replica already processed it." A POST is sent
\* to the first origin alone.
PostToFirst(asked) == asked = 1

\* Caching and failover: "Failures translate into HTTP statuses: the peer's own 503 or 504 if it
\* returned one, 504 for timeouts or unreachable peers, and 502 for everything else." `sent` is the
\* last answer the call had from an origin: a 503, another status of 500 or above, or none at all.
FailureStatus(status, sent) ==
    status = CASE sent = "busy" -> 503
               [] sent = "nothing" -> 504
               [] OTHER -> 502

\* Caching and failover: "Your app logs the failure once with a diagnostic code". The peer handle's
\* JSDoc: "a hop the asking request ended itself throws its own error, unsaid." A call that failed is
\* said once; one that did not fail (it was answered, or its request ended it) is not said.
SaidOnce(said, failed) == said = IF failed THEN 1 ELSE 0

\* Mounting apps: "flushes your layout immediately with a placeholder in the slot, then streams the
\* peer's page into the same HTTP response once it arrives." A streamed read shows its placeholder
\* while it waits.
PlaceholderFirst(streamed, waiting, shown) == streamed /\ waiting => shown = "fallback"

\* Mounting apps: "If the peer returns a 404 or 500 page, that page renders inside your layouts and
\* your app responds with the peer's status code", "A redirect returned by the peer is re-thrown as
\* your own redirect", and "If the peer is down or exceeds its `timeout`, the load fails with a 502,
\* 503, or 504". Streamed: "a peer's error status cannot alter the response status; instead, the slot
\* displays the" unavailable card ", just as it does when a peer fails outright. A redirect from the
\* peer renders a" moved link "to the new address." What a mount shows for what its read got (`page`:
\* the peer's document, its error page or its redirect; `failed`: the call failed with `status`).
Shows(streamed, got, status, shown, shown_status) ==
    IF streamed
    THEN shown = CASE got = "ok" -> "doc"
                   [] got = "moved" -> "movedcard"
                   [] OTHER -> "card"
    ELSE /\ shown = CASE got = "ok" -> "page"
                      [] got = "errpage" -> "page"
                      [] got = "moved" -> "redirect"
                      [] OTHER -> "error"
         /\ shown_status = CASE got = "ok" -> 200
                             [] got = "errpage" -> 500
                             [] got = "moved" -> 302
                             [] OTHER -> status

\* Mounting apps: "An outage on another team cannot hang your page." A read that started ends: it is
\* answered, fails, or its request ends.
Settled(waiting) == ~waiting

\* packages/federation/src/hop.ts `drop_answer`: "Every answer a request to a peer does not read
\* goes here." No answer the peer sent is left unread and not let go.
Released(loose) == loose = 0
====

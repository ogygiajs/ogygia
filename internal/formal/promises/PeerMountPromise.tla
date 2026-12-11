---- MODULE PeerMountPromise ----
\* What a peer's page reads owe the app that mounts the peer, from the federation docs' Caching and
\* failover, Mounting apps and Cross-app thaw pages and the JSDoc of the peer handle
\* (packages/federation/src/peer.ts), with no mechanism. A read asks the peer for a page document:
\* it is answered from the peer's document cache, or waits on a call to the peer, and the mount
\* shows what came back.
EXTENDS Prelude

\* Caching and failover: "Requests that ask a peer for the same page document at the same time
\* share one call" and "the read that finds it starts one refresh in the background". A read that
\* finds a call out for its page (a read's, or a refresh beside a stale copy) starts no other.
SharesOneCall(found_out, started) == found_out => ~started

\* Caching and failover: "When every request waiting on a call has ended, the call is cancelled."
\* A read's call that is out has a request still waiting on it.
CancelledWhenAllLeft(out, waiting) == out => waiting # {}

\* Caching and failover: "Only answers with a status under 400 and no redirect." The flights the
\* cache is made of: "its answer kept for as long as you say, and never a failure." What the cache
\* keeps is the peer's own document, answered with a status under 400 and no redirect.
KeptIsGood(kept, answer) == kept => answer = "ok"

\* Caching and failover: "A refresh that fails, or answers an error, keeps the good copy, and the
\* next stale read tries again." A call that ends any other way than with a good document leaves
\* the copy kept beside it as it was.
RefreshKeepsGood(had, answer, before, after) == had /\ answer # "ok" => after = before

\* Caching and failover: "A cached read, fresh or stale, never waits." and "so a slow peer never
\* delays a cached read". A read that finds a copy kept is answered with it at once.
CachedNeverWaits(found_kept, answered) == found_kept => answered

\* Caching and failover, how entries leave: "Not by age. An entry leaves when the cache is full,
\* when a" thaw notice names one of its tags, or when a POST clears the cache. A copy whose ttl ran
\* out is still kept.
NotByAge(kept_before, kept_after) == kept_before => kept_after

\* Caching and failover: "A read never returns a page from before a change it waited across." The
\* peer handle's JSDoc: "nothing read while it was out is kept past its end (#331)". Cross-app
\* thaw: "drops its cached documents from that peer". A page a read is answered with is no older
\* than the newest change the app had heard of (a notice taken, a POST ended) as it answered.
NeverFromBefore(version, heard) == version >= heard

\* The peer handle's JSDoc: "Thaw: drop cached documents carrying any of these tags" and "a thaw
\* cannot tell an answer's tags before then, so a fetch for other tags goes on, #294". A notice that
\* names none of a page's tags leaves its copy and its call as they were.
OtherTagsStay(dropped) == ~dropped

\* Cross-app thaw: "A notice is applied once: a copy with the same id within 10 minutes is answered"
\* deduped. A copy of a notice already taken drops nothing.
CopyAppliedOnce(dropped) == ~dropped

\* Caching and failover: "ask the first, and move on to the next when it gives no answer, times
\* out, or answers 500 or above. An answer under 500 is the answer, a 404 included." A call fails
\* only once it has asked every origin.
FailsOver(failed, asked, origins) == failed => asked = origins

\* Caching and failover: "A `POST` goes only to the first origin: sending a form to a second server
\* after the first may have run it risks writing twice." A POST is sent to the first origin alone.
PostToFirst(asked) == asked = 1

\* Caching and failover: "The status each failure turns into is the peer's own 503 or 504 when it
\* sent one, 504 for no answer, and 502 for anything else." `sent` is the last answer the call had
\* from an origin: a 503, another status of 500 or above, or none at all.
FailureStatus(status, sent) ==
    status = CASE sent = "busy" -> 503
               [] sent = "nothing" -> 504
               [] OTHER -> 502

\* Caching and failover: "Your app logs it once with a code". The peer handle's JSDoc: "a hop the
\* asking request ended itself throws its own error, unsaid." A call that failed is said once; one
\* that did not fail (it was answered, or its request ended it) is not said.
SaidOnce(said, failed) == said = IF failed THEN 1 ELSE 0

\* Mounting apps: "sends your layout straight away with a placeholder in the slot, and swaps the
\* peer's page in down the same response when it answers." A streamed read shows its placeholder
\* while it waits.
PlaceholderFirst(streamed, waiting, shown) == streamed /\ waiting => shown = "fallback"

\* Mounting apps: "The peer's own 404 or 500 page renders under your layouts, and your app answers
\* with that status", "A redirect from the peer is thrown again as your redirect", and "A peer
\* that's down, or slower than its" timeout "fails the load with a 502, 503 or 504". Streamed:
\* "a peer's error status can't reach the response: the slot shows the" unavailable card "instead,
\* as it does for a peer that fails. A redirect shows a" moved link "to the new address." What a
\* mount shows for what its read got (`page`: the peer's document, its error page or its redirect;
\* `failed`: the call failed with `status`).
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

\* Mounting apps: "Another team's outage can't hang your page." A read that started ends: it is
\* answered, fails, or its request ends.
Settled(waiting) == ~waiting
====

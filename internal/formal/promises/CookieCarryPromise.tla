---- MODULE CookieCarryPromise ----
\* What a request's cookies owe the answer a plugin builds outside Kit's `resolve` (a route table
\* served from the hook), from the JSDoc of packages/core/src/server/cookie-carry.ts and the
\* router's changelog of #2362, with no mechanism. A write is the request's own (`cookies.set`, or
\* a cookie Kit's fetch copied from a sub-request the app answered) or not (a sub-request someone
\* else answered). The answer carries lines, each a cookie's name, resolved path and value.
EXTENDS Prelude

\* The router's changelog: "A table served from the hook now sends the cookies the request set, as
\* Kit's own answers do, including those its loads, actions and hooks set." cookie-carry.ts: "each
\* once, keyed as Kit keys it (domain, resolved path, encoded name)". The answer carries each
\* cookie the request wrote before it exactly once, by its resolved path, and none it did not.
EachOnce(times, wrote) == times = IF wrote THEN 1 ELSE 0

\* cookie-carry.ts: "its last write winning". The value a line carries is the one the request's
\* last write of that cookie before the answer gave it.
LastWins(carried, last) == carried = last

\* cookie-carry.ts: "copied by Kit's fetch from a sub-request the app answered"; `served` marks
\* "the one answer whose cookies Kit copies into the request that fetched it". A line carries only
\* a write of the request's own, made before the answer.
OwnOnly(own, before) == own /\ before

\* cookie-carry.ts: "a path ending in `.html` sent for its data file too". Each line of a cookie
\* whose path ends in `.html` has one line for its data file, with its value; no other line has one.
HtmlTwin(twins, html) == twins = IF html THEN 1 ELSE 0

\* cookie-carry.ts: "Once per request: the answer that leaves first carries them". A later answer
\* carries no cookie.
FirstCarries(later) == later = 0

\* cookie-carry.ts: "A write after the answer left is refused with `cookie_after_answer`". The
\* router's changelog: "A cookie set after a hook-served answer has gone out (from a late region, or
\* a streamed page after its first part) throws `cookie_after_answer` instead of being dropped
\* without a word". A write of the request's own after the answer is refused, and none before it.
RefusedAfter(refused, own, after) == refused <=> (own /\ after)

\* The core docs' request model page: "Core calls each owner's `persist` hook once per response when
\* assembling response headers, covering every response type including page store hits." The first
\* answer asks the owner once, and carries one line for the state it holds, and none when it holds
\* none.
PersistOnce(calls, carried, owed) == calls = 1 /\ carried = owed

\* The core docs' request model page: "Once response headers have been flushed, no new cookies can be
\* attached ... causing core to warn once per route with ... instead of silently dropping the
\* update." It is said (`state_after_answer`) exactly when the owner's state changed after the answer
\* persisted it.
StateAfterAnswerSaid(changed_after, said) == said <=> changed_after
====

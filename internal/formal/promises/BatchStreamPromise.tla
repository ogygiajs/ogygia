---- MODULE BatchStreamPromise ----
\* What a batch of holes owes the holes it carries and the page that sent it, from the JSDoc of
\* `streamFrames` (packages/core/src/runtime/frame-nav.ts), of `release` and `fail`
\* (packages/core/src/runtime/frame-store.ts), of the `stream` policy (packages/core/src/policies.ts),
\* of `build_parcel` and `batch_stream` (packages/core/src/server/stream-regions.ts) and AGENTS.md,
\* with no mechanism. A hole joined to its part waits; it is answered with its part, asks on its
\* own, or fails.
EXTENDS Prelude

\* streamFrames: "the promise resolves when the response ends, however it ends: called off with its
\* visit, stalled, refused, or failed (the request or the body breaking off) is never a rejection."
Open(c) == c \in {"sending", "reading"}
Ended(c) == c = "ended"
NeverRejects(rejected) == ~rejected

\* AGENTS.md: "A wait never hangs." A hole joined to its part is answered, asks on its own, or
\* fails.
Waits(w) == w = "waiting"
Heard(w) == w # "waiting"

\* streamFrames: "it stops the request and lets go of its body once each such page has ended. Every
\* other end lets go of the body too (the end mark, a stall, a refusal), and the holes it did not
\* carry fetch on their own". Once the batch ended, no part is left waiting on it.
LetsGo(ended, promised) == ended => ~promised

\* The stream policy: "A batch stream of holes: given up when it sends no bytes for longer than its
\* server may take for one part". A batch quiet that long has ended.
GivenUp(quiet, ended) == quiet => ended

\* release: "joined binders ask again in ... and their own fetch runs (nothing failed, the batch just
\* did not carry it)". fail: "the binders joined there hear it as their own fetch failing, and retry
\* by their policy; nobody asks again on their own at once." streamFrames: "but for a server error
\* or a 429 to the whole batch: that is each hole's own try failing". A hole answered by the batch
\* was answered with its own part (never an empty answer); one that asks on its own was not failed
\* by the server; one that fails was.
Answer(w, its_own, error) ==
    /\ w = "html" => its_own
    /\ w = "own" => ~error
    /\ w = "failed" => error

\* build_parcel: "so its content can never close the box or forge a parcel for another slot." What
\* an address shows from the batch is its own part, or nothing.
OwnSlot(empty, its_own) == empty \/ its_own

\* The stream policy: "given up". Nothing the batch reads after it was given up (a stall, the page
\* that ended) is written: a code fact, not a quote, past "given up".
LateDropped(late) == ~late

\* batch_stream: "a parcel that lands after that is dropped, never written to the closed stream".
ClosedDropped(wrote) == ~wrote

\* batch_stream: "every call renders at once, and each answer goes out as its parcel the moment it
\* settles, whatever the order; the done sentinel ends it." The done mark goes out once no call
\* still renders.
DoneLast(done, rendering) == done => ~rendering
====

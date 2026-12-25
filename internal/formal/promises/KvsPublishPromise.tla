---- MODULE KvsPublishPromise ----
\* What publishing an app's nodes to a CloudFront KeyValueStore owes its edges, from postrender's
\* CloudFront page (the proposed sentences below, for its docs), with no mechanism. Processes in
\* every region publish through one lease and the store's ETag; a deploy moves the app's build
\* pointer, and the old build's nodes are swept after the drain.
EXTENDS Prelude

\* Proposed: "No node put the publisher counted as done is lost to a concurrent writer: every write
\* carries the store's ETag, and a stale one is read again and retried." Every put counted done is
\* in the store, until a later put of the same key.
NoLostPut(stored) == stored

\* Proposed: "One process in one region writes the store at a time while it holds the publish lease,
\* so writers never retry against each other." No two processes send a batch at once.
OneWriterWhileLeased(both_sending) == ~both_sending

\* Proposed: "The old build's nodes are deleted after the deploy drain, and the sweep never reaches
\* a node of the build the pointer names." Every node the current build published stays.
SweepAfterDrain(stored) == stored

\* Proposed: "The pointer moves to a new build only after the nodes queued for that build before it
\* are published." Once the pointer names the new build, its node is in the store.
PointerAfterNodes(moved, published) == moved => published

\* Proposed: "A node an edge reads that disagrees with origin's walk is repaired on the request
\* that shows it, whether the edge stopped short of origin's walk or went deeper." A disagreement a
\* request showed heals.
Unhealed(shown, agrees) == shown /\ ~agrees
Healed(shown, agrees) == agrees
====

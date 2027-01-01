---- MODULE ContentCollectionPromise ----
\* What a content collection owes the reads of it and the live source it follows, from the
\* collections docs (apps/docs/src/content/docs/10-content/01-collections) and the content changelog,
\* with no mechanism. A collection reads its source in full on its first read, follows the source's
\* changes, and is replaced on the dev server when its module runs again.
EXTENDS Prelude

\* Custom sources: `init()` "Runs once before the first read." A source's init succeeds at most once.
RunsOnce(inits) == inits <= 1

\* The changelog: "A collection whose first load fails (the source down, its init or a schema check
\* failing) no longer keeps the failure: the next read loads it again". Nothing it keeps is a failure.
NeverKept(kept) == kept # "failed"

\* Live sources: "The collection opens its live subscription on the first full read" ... "*before*
\* reading the initial snapshot, so changes occurring during that read are never missed." A first
\* read out while it follows is subscribed.
SubscribedFirst(reading, subscribed) == reading => subscribed

\* "If `live()` throws, the subscription is treated as dropped" ... "is logged, and the collection
\* reconnects". Each drop is said; that each failed read again is said too is a code fact, not
\* quoted.
DropSaid(said, seen) == said = seen

\* "On each reconnect, it re-reads the full source so no intermediate changes are lost, and it
\* continues retrying as long as the process is running." "so changes occurring during that read are
\* never missed." A collection that follows its source and is behind it catches up, unless it stops
\* following.
Behind(followed, cat, src) == followed /\ cat # src
Caught(followed, cat, src) == ~followed \/ cat = src

\* "On each reconnect, it re-reads the full source so no intermediate changes are lost." The quote is
\* about a reconnect; past a replaced collection it backs this only loosely. A catalog never goes
\* back to an older version of the source than it holds.
NeverBack(cat, next) == next >= cat

\* "If the async iterable completes normally, the collection stops listening and keeps its current
\* state." Once it ended, no retry waits and no connection is open.
EndStops(ended, retrying, open) == ended => ~retrying /\ ~open

\* Dev reloading: "When a collection module re-evaluates, its previous instance is replaced and any
\* active live subscription on the old instance is closed." A replaced collection holds no
\* connection; that it holds no retry is a code fact, not quoted.
ClosesOnReplace(replaced, open, retrying) == replaced => ~open /\ ~retrying

\* "Runs once before the first read." and "the next read loads it again": a read waiting on the
\* collection's load is answered.
Loading(s) == s \in {"init", "read"}
Answered(s) == s \notin {"init", "read"}
====

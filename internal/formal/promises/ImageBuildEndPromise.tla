---- MODULE ImageBuildEndPromise ----
\* What @ogygia/image's build end owes the builds that run it, from the JSDoc of
\* packages/image/src/vite/build-end.ts, the image files docs
\* (apps/docs/src/content/docs/20-image/07-files) and the image changelog, with no mechanism. A
\* build's server leg prerenders pages whose image URLs hold the build's mark; its end makes the
\* files and points the pages at them; an adapter publishes the pages Kit wrote.
EXTENDS Prelude

\* build-end.ts: "The build's end: the one moment after the prerender and before the adapter, when
\* the build makes every file a prerendered page names and points the pages at them". A build that
\* publishes and did not fail ran its end, without a failure, before.
EndsBeforePublish(published, failed, ended_ok) == (published /\ ~failed) => ended_ok

\* The image files docs: "Once the files exist, the build removes the mark from every prerendered
\* file." "A file that can't be made fails the build" ... "rather than ship a page with a missing
\* image". A page published with a mark in it is a page with missing images: only a build that
\* fails publishes one.
ShipsNoMissing(published, marked, failed) == (published /\ marked) => failed

\* The changelog: "the prerendered pages of a build that could not make an image are removed from
\* the build output if they still hold that build's mark host, so no later rebuild publishes them."
\* A publish never holds a marked page another build or rebuild prerendered.
NoLaterPublish(published, marked, own) == (published /\ marked) => own

\* build-end.ts: "So an app build may start at any time, whatever the last one left, and no hook of
\* one ends another." A hook of one app build moves no other app build's end.
NoHookEndsAnother(moved, own) == moved => own

\* BuildEnd.close: "an end that build owes runs now, and one that failed fails it." The last hook
\* that ran an end settles as that end did.
FailsLastHook(ran, ok, end_ok) == ran => (ok <=> end_ok)
\* The end it runs settles, and so does the hook.
Running(call) == call # "none"
Settled(call) == call = "none"

\* build-end.ts: "If it is watched, its server leg starts again: an end still owed runs then, before
\* the rebuild. If that end fails, it says so" ... "and the rebuild goes on". A rebuild never starts
\* with its app build's end still owed; an owed end that fails then is said once each; the rebuild's
\* start never fails for it.
NoneOwedOnRebuild(rebuilding, owed) == rebuilding => ~owed
OwedFailureSaid(failed, said) == said = failed
RebuildGoesOn(started, threw) == started => ~threw

\* build-end.ts: "a watch rebuild of legs an app build hook built" ... "The end runs as the server
\* leg is written, before the prerender, and is late". An end runs late exactly when it is a watch
\* rebuild's, of a leg an app build hook built, run as the leg is written.
LateOnlyRebuild(late, rebuild_written) == late <=> rebuild_written

\* build-end.ts `Names`: "What an app build's ends named their files by, for a later rebuild to find
\* them". `End`: "whose pages find the files the build has made by `names`". A late end sees every
\* name the app build's earlier ends gave.
NamesFound(late, sees, named) == late => (sees = named)

\* BuildEnd.open: "a new app build. True: the one before it stopped short of its end (it failed, or
\* still goes on)." The first hook of an app build answers whether the one before still owed its
\* end.
ToldShort(opened, short, owed) == opened => (short = owed)
====

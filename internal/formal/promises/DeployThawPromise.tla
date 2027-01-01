---- MODULE DeployThawPromise ----
\* What a producer's deploy thaw owes its peers, from the federation docs' Cross-app thaw page
\* (Deploys) and the JSDoc of the deploy check (packages/federation/src/serve.ts), with no
\* mechanism. After a deploy, the producer tells every peer to clear what it stored of the build
\* before, and tries again until each took it or its rounds are spent.
EXTENDS Prelude

\* Deploys, only producers send it: "An app with no expose and no widgets never does."
OnlyProducers(producer, sent) == ~producer => ~sent

\* Deploys: "it asks postrender which build it saw last" ... "and if that's another build, it
\* sends every peer". A notice goes out only once the store said another build.
NewBuild(sent, other) == sent => other

\* Deploys: "The first instance to see the new build moves the record, and only it owes the
\* notice". The instance that owes it never asks the store again: the store answers it once.
AskedOnce(answers) == answers <= 1

\* Deploys: "The notice goes again, under the same id".
SameId(ids) == ids <= 1

\* Deploys: "it sends every peer" and "The notice goes again, under the same id, only to the peers
\* that missed it". A round goes to the peers the thaw is owed to: every peer first, then those that
\* missed the round before.
SentTo(sent, owed) == sent = owed

\* Deploys: "only to the peers that missed it, for 10 rounds."
RoundsCapped(rounds, max) == rounds <= max

\* Deploys: "Then the producer logs" ... "naming them". The warning names the peers that missed
\* the last round, once every round was sent.
Named(warned, named, missed, rounds, max) == warned => named = missed /\ rounds = max

\* Deploys: "A failed store check, or peers that didn't take the notice, are tried again" ... "Then
\* the producer logs" ... "naming them". Deploys: "A new producer build should clear every shell
\* page". A check is done for good only when the store held no other build at the deploy, every peer took
\* the notice, or the warning named who never did.
NeverLost(done, no_new_build, all_took, warned) == done => no_new_build \/ all_took \/ warned

\* Deploys: "The first instance to see the new build moves the record". A newer build moved it
\* last, so an instance of an older build never moves it back.
KeepsNewer(newer, still) == newer => still

\* Deploys: "The first instance to see the new build moves the record". A check done for good left
\* the record at its build, or at a newer one.
Moved(done, moved) == done => moved

\* Deploys: "at least 30 seconds after the last try, with no timer of its own". A check tried
\* again starts on a request, and only once that long has passed.
AfterWait(starts, waited) == starts => waited

\* Proposed (postrender's Deploys page): "Before a deploy evicts the previous build's pages, it
\* writes down which pages they were, so `warm` renders them again for the new build." Once the
\* build before's pages were evicted, the snapshot `warm` reads holds them.
WarmSeesPrevious(evicted, seen) == evicted => seen

\* Proposed (postrender's Deploys page): "The previous build's copies are purged at every edge at
\* once, and again after the deploy drain, so copies an old instance stored while it drained are
\* gone too." Once the build before's pages were evicted, the purge after the drain is queued.
DrainPurged(evicted, queued) == evicted => queued

\* The deploy check's JSDoc: "One check (it never throws)." and "start it, join the one running, or
\* nothing". A check started ends.
Ended(checking) == ~checking
====

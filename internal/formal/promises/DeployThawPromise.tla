---- MODULE DeployThawPromise ----
\* What a producer's deploy thaw owes its peers, from the federation docs' Cross-app thaw page
\* (Deploys) and the JSDoc of the deploy check (packages/federation/src/serve.ts), with no
\* mechanism. After a deploy, the producer tells every peer to clear what it stored of the build
\* before, and tries again until each took it or its rounds are spent.
EXTENDS Prelude

\* Deploys, only producers send it: "Apps with neither `expose` nor `widgets` never send deploy
\* notices."
OnlyProducers(producer, sent) == ~producer => ~sent

\* Deploys: "it asks postrender which build ID (`version.name` in SvelteKit) it last saw, and if the
\* current build differs, it broadcasts `'all'` to every peer". A notice goes out only once the store
\* said another build.
NewBuild(sent, other) == sent => other

\* Deploys: "The first instance to observe the new build updates the stored record and takes
\* ownership of sending the notice". The instance that owes it never asks the store again: the store
\* answers it once.
AskedOnce(answers) == answers <= 1

\* Deploys: "Retries reuse the same notice ID".
SameId(ids) == ids <= 1

\* Deploys: "it broadcasts `'all'` to every peer" and "Retries reuse the same notice ID and only
\* target peers that have not yet acknowledged it". A round goes to the peers the thaw is owed to:
\* every peer first, then those that missed the round before.
SentTo(sent, owed) == sent = owed

\* Deploys: "only target peers that have not yet acknowledged it, for up to 10 rounds."
RoundsCapped(rounds, max) == rounds <= max

\* Deploys: "After that, the producer logs" ... "listing the unreachable peers". The warning names
\* the peers that missed the last round, once every round was sent.
Named(warned, named, missed, rounds, max) == warned => named = missed /\ rounds = max

\* Deploys: "If the store check fails or some peers do not accept the notice, the producer retries"
\* ... "After that, the producer logs" ... "listing the unreachable peers". Deploys: "Whenever a
\* producer deploys a new build, every shell page that baked its fragments needs to be cleared". A
\* check is done for good only when the store held no other build at the deploy, every peer took the
\* notice, or the warning named who never did.
NeverLost(done, no_new_build, all_took, warned) == done => no_new_build \/ all_took \/ warned

\* Deploys: "The first instance to observe the new build updates the stored record". A newer build
\* moved it last, so an instance of an older build never moves it back.
KeepsNewer(newer, still) == newer => still

\* Deploys: "The first instance to observe the new build updates the stored record". A check done for
\* good left the record at its build, or at a newer one.
Moved(done, moved) == done => moved

\* Deploys: "at least 30 seconds after the previous attempt, with no background timer of its own". A
\* check tried again starts on a request, and only once that long has passed.
AfterWait(starts, waited) == starts => waited

\* Proposed (postrender's Deploys page): "Taking the snapshot before evicting ensures `warm()` knows
\* which pages to pre-populate for the new build." Once the build before's pages were evicted, the
\* snapshot `warm` reads holds them.
WarmSeesPrevious(evicted, seen) == evicted => seen

\* Proposed (postrender's Deploys page): "Purging the previous build's copies both immediately and
\* after the deploy drain guarantees that anything an older draining server instance cached is
\* cleared as well." Once the build before's pages were evicted, the purge after the drain is queued.
DrainPurged(evicted, queued) == evicted => queued

\* The deploy check's JSDoc: "One check (it never throws)." and "start it, join the one running, or
\* nothing". A check started ends.
Ended(checking) == ~checking
====

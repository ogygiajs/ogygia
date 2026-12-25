---- MODULE VerdictPromise ----
\* What the cache headers of an answer owe every cache between origin and the browser, from the
\* core docs' caching page and the JSDoc of packages/core/src/server/verdict.ts (`VERDICT`) and
\* `owned()`, with no mechanism. An answer is open when a shared cache may keep it: `public`, a
\* lifetime with no `private`, or a lifetime in the header only the proving edge reads.
EXTENDS Prelude

\* "Core alone writes `cache-control`; plugins never write it." No one but core writes it after
\* the app.
OneWriter(writers) == writers \subseteq {"core"}

\* "No stage after the verdict makes a private answer public."
NoWiden(was_open, open) == ~was_open => ~open

\* "A keyed answer is public only when the edge that forwarded it proved every keyed vary origin
\* read, with equal values and equal source hashes, on a connection whose edge proof held."
HandshakeCovers(open, proven, covers) == open => (proven /\ covers)

\* "When the value an edge keyed on differs from the value origin decided, the answer is private
\* and nothing is stored under that key."
CarrierMatchesRequest(differs, open) == differs => ~open

\* "A browser never gets a fresh public keyed copy: the answer carries `max-age=0`."
PublicKeyedNotBrowserFresh(open, max_age) == open => max_age = 0

\* "No lifetime the verdict writes, fresh or stale, reaches past the earliest `changesAt` of the
\* keyed varies."
NoServePastChange(longest, scheduled, left) == scheduled => longest <= left

\* "A private keyed answer's `Vary` names what its keyed varies were read from, and nothing else."
\* "It keeps the app's `max-age` only when every keyed vary came from a cookie or the listed query."
VaryNamesWhatWasRead(named, read, kept, carried) == named = read /\ (kept => carried)

\* "A URL with a listed query parameter is public only when the edge proved the resource it keyed."
QueryResourceProved(unproved, open) == unproved => ~open

\* "A proved public answer carries `Vary: og-key`, and its shared lifetime goes only to the header
\* the proving edge reads, when its edge has one."
PublicKeyedVariesOnProof(open, varied, targeted, in_target) == open => (varied /\ (targeted => in_target))

\* "An answer that persists state is `private, no-store`."
PersonalPrivate(personal, no_store) == personal => no_store

\* "A keyed answer is private unless its edge proved it, on every answer path."
KeyedPrivateByDefault(unproved, private) == unproved => private

\* "A keyed private answer keeps the `max-age` the app set before any plugin ran."
AppMaxAgeKept(carried, set, kept) == (carried /\ set) => kept

\* "A public answer never carries `Vary: Cookie`."
PublicNoVaryCookie(open, cookie) == open => ~cookie

\* "An answer whose headers cannot be changed is rebuilt before core writes its headers."
ImmutableRebuilt(changes, immutable, rebuilt) == (changes /\ immutable) => rebuilt

\* "An app with no varies, no persisted state and no page store gets its headers as it set them."
UnchangedWithoutOptIn(opted, untouched) == ~opted => untouched

\* "An answer that read a per-visitor vary is private, with or without a page store." "It keeps a
\* `max-age` only when the app itself said `private`." "One a page store saw, where the app set no
\* `cache-control`, is `private, no-store`."
PerVisitorNeverPublic(per_visitor, open, private, max_age, app_private, seen, no_store) ==
    per_visitor =>
        /\ ~open /\ private
        /\ app_private \/ max_age = 0 \/ no_store
        /\ seen => no_store

\* "A vary that is the same for every request is neither keyed nor per-visitor." A page store's
\* grant of an answer that read only such a vary, where the app did not say `private` itself, is
\* kept by shared caches.
SameVaryShared(granted, open) == granted => open
====

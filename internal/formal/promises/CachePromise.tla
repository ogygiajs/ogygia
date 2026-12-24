---- MODULE CachePromise ----
\* What a cache owes its app, from packages/machine/README.md and the JSDoc of
\* packages/machine/src/cache.ts, with no mechanism.
EXTENDS Prelude

\* "Always bounded." / "The most total weight it keeps".
Bounded(held, max) == held <= max

\* `max`: "Past it, the expired go first, then the least recently used." Once a value went for
\* size, no value past its age is still held.
ExpiredFirst(went_for_size, expired_left) == went_for_size => ~expired_left

\* "`get` is a use, `peek` is not." / "a use: the least recently used go first past `max`". A value
\* that went for size was used before every value it could have gone in place of that stays.
LeastRecentFirst(gone_at, stays_at) == \A p \in stays_at : gone_at < p

\* `pinned`: "it counts against `max` but never goes for size".
PinnedStays(went_for_size, pinned) == went_for_size => ~pinned

\* `max`: "A value heavier than `max` (...), or one only pinned values could make room for, is not
\* kept: `set` says `false`, nothing goes for size, and what the key held stays." / `set`: "`false`
\* when it was not kept (...), and then what the key held stays."
Refused(kept, went_for_size, key_stays) == ~kept => ~went_for_size /\ key_stays

\* The same lines: `set` says `false` only for what they name. Past `max` the expired go first,
\* then the least recently used not pinned, so a set those can make room for is kept.
KeptWhenRoom(room, kept) == room => kept

\* `world`: "Values carry the stamp they were made at (`set(key, value, { stamp })`): an older one
\* never replaces a newer."
NeverOlder(replaced, older) == replaced => ~older

\* `onEvict`: "Hears each value that leaves, after it left, in order". `went` is every value that
\* left, in the order it left; `heard` what was told: each once, in that order. Only each once, in
\* order, is checked here. That each is told only once it left is checked by the CacheNotices rig:
\* as each notice starts, the code's `entries()`, `size` and `has` of its key are compared with
\* what the design holds then.
HeardInOrder(heard, went) == IsPrefix(heard, went)

\* The same line: each value that leaves is heard. The n-th value went, and it was heard.
Went(went, heard, n) == Len(went) >= n
Heard(went, heard, n) == Len(heard) >= n

\* "Notices never break it. A notice that throws is reported (`machine_evict_failed`) and the rest
\* still run."
SaidOnce(said, threw) == said = threw

\* "An ended cache keeps nothing: `set` says `false`, every read finds nothing."
KeepsNothing(ended, held) == ended => held = 0
====

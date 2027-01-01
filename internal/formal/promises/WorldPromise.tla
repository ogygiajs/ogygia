---- MODULE WorldPromise ----
\* What a world owes the data stamped in it, from packages/machine/README.md and the JSDoc of
\* packages/machine/src/world.ts, with no mechanism.
EXTENDS Prelude

\* "A stamp only moves forward." / bump(): "Moves the world on": a move takes the stamp past every
\* stamp before it.
OnlyForward(before, after, moved) == after >= before /\ (moved => after > before)

\* "An empty `bump([])` moves nothing."
MovesNothing(changed) == ~changed

\* "It errs one way: data may be made again that was still good, never kept when it was not." /
\* fresh(): "Still the world `stamp` was taken in: nothing moved since (with `keys`: none of them,
\* and not the whole world)."
NeverKeptWhenNot(fresh, moved) == fresh => ~moved

\* "on a keyed world, `bump(keys)` only those that read `keys`, and `fresh(stamp, keys)` asks about
\* those keys alone": a stamp none of whose keys moved since, and not from before the floor, is
\* still fresh about them.
OnlyWhatReadKeys(fresh, moved, before_floor) == (~moved /\ ~before_floor) => fresh

\* "A keyed world remembers the moves of its newest 4096 keys; an older one folds into a floor
\* that puts every stamp before it out of date." `last` is each key's last move since the whole
\* world last moved (0: none), `kept` how many keys it remembers, `whole` the stamp of the whole
\* world's last move: the floor is the newest move that is no longer among the newest `kept`.
Floor(last, kept, whole, stamps) ==
    LET folds == {t \in stamps : Cardinality({k \in DOMAIN last : last[k] >= t}) > kept}
        all == folds \cup {whole}
    IN CHOOSE t \in all : \A u \in all : t >= u

\* The same line: "a floor that puts every stamp before it out of date".
FloorPutsOut(fresh, before_floor) == before_floor => ~fresh

\* "A stamp from the future is never fresh."
FutureNeverFresh(fresh, future) == future => ~fresh

\* "`fresh(stamp)` with no keys asks whether anything at all moved."
AnythingMoved(fresh, moved_any) == fresh = ~moved_any
====

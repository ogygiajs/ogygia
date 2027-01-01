---- MODULE World ----
\* One keyed world (packages/machine/src/world.ts: stamp, fresh, bump): its stamp, its floor, and
\* the last move of each key it remembers, oldest first. A bump of the whole world moves the stamp
\* on, sets the floor to it and forgets every key; a bump of some keys moves the stamp on and moves
\* each key to the back of the line at that stamp, then folds the oldest past KeysKept into the
\* floor; a bump of no keys does nothing. A read is fresh(stamp, keys) or fresh(stamp), asked of
\* every stamp up to one past the newest the world can reach and every set of keys, after each
\* step (`ans[s]`: the sets of keys fresh(s, keys) is true of; `whole_ans`: the stamps fresh(s)
\* is true of). `hist` is every move made, and `first` the number of moves made when the world
\* first showed each stamp: what data stamped with it was made before.
EXTENDS Prelude, Planted

CONSTANTS Keys, KeysKept, MaxMoves

VARIABLES at, floor, moved, hist, first, ans, whole_ans

vars == <<at, floor, moved, hist, first, ans, whole_ans>>

P == INSTANCE WorldPromise

Top == MaxMoves + 1
\* `first` of a stamp the world never showed.
Never == MaxMoves + 1
Stamps == 0..Top

\* The stamp of k's move the world remembers, or 0.
LastIn(m, k) ==
    IF \E i \in DOMAIN m : m[i][1] = k THEN m[CHOOSE i \in DOMAIN m : m[i][1] = k][2] ELSE 0

\* The entries of m at the places in `at_places`, in their order.
Pick(m, at_places) ==
    [i \in 1..Cardinality(at_places) |->
        m[CHOOSE j \in at_places : Cardinality({x \in at_places : x < j}) = i - 1]]

\* The keys of K, least first: the order a bump is handed them in.
Sorted(K) == [i \in 1..Cardinality(K) |-> CHOOSE k \in K : Cardinality({j \in K : j < k}) = i - 1]

\* The code's fresh(stamp, keys) over a state of it.
Answers(a, f, m) ==
    [s \in Stamps |->
        {J \in SUBSET Keys : s >= f /\ s <= a /\ (s = a \/ \A k \in J : LastIn(m, k) <= s)}]

Init ==
    /\ at = 0
    /\ floor = 0
    /\ moved = <<>>
    /\ hist = <<>>
    /\ first = [s \in Stamps |-> IF s = 0 THEN 0 ELSE Never]
    /\ ans = Answers(0, 0, <<>>)
    /\ whole_ans = {0}

\* What every read answers once the step is taken, and the stamp the world first shows.
Asked ==
    /\ ans' = IF Bug("future_fresh")
              THEN [s \in Stamps |->
                       {J \in SUBSET Keys : s >= floor'
                           /\ (s = at' \/ \A k \in J : LastIn(moved', k) <= s)}]
              ELSE Answers(at', floor', moved')
    /\ whole_ans' = IF Bug("unkeyed_reads_keys") THEN {s \in Stamps : s >= floor' /\ s <= at'}
                    ELSE {at'}
    /\ first' = IF first[at'] # Never THEN first ELSE [first EXCEPT ![at'] = Len(hist')]

BumpAll ==
    /\ at < MaxMoves /\ Len(hist) < MaxMoves
    /\ at' = at + 1
    /\ floor' = IF Bug("whole_keeps_floor") THEN floor ELSE at + 1
    /\ moved' = <<>>
    /\ hist' = Append(hist, [all |-> TRUE, keys |-> Keys, at |-> at + 1])
    /\ Asked

\* bump(K): each key of K goes to the back of the line at the new stamp; the oldest past KeysKept
\* fold into the floor. An empty K moves nothing.
BumpKeys(K) ==
    /\ at < MaxMoves /\ Len(hist) < MaxMoves
    /\ IF K = {}
       THEN IF Bug("empty_moves")
            THEN /\ at' = at + 1
                 /\ UNCHANGED <<floor, moved, hist>>
                 /\ Asked
            ELSE UNCHANGED vars
       ELSE LET t == IF Bug("keyed_same_stamp") THEN at ELSE at + 1
                kept == IF Bug("keyed_bump_clears") THEN <<>>
                        ELSE IF Bug("moved_keeps_place")
                        THEN [i \in DOMAIN moved |->
                                 IF moved[i][1] \in K THEN <<moved[i][1], t>> ELSE moved[i]]
                        ELSE Pick(moved, {i \in DOMAIN moved : moved[i][1] \notin K})
                added == IF Bug("moved_keeps_place") /\ ~Bug("keyed_bump_clears")
                         THEN Sorted({k \in K : ~\E i \in DOMAIN moved : moved[i][1] = k})
                         ELSE Sorted(K)
                line == kept \o [i \in DOMAIN added |-> <<added[i], t>>]
                over == Len(line) - KeysKept
                gone == IF over <= 0 THEN <<>>
                        ELSE IF Bug("fold_newest") THEN SubSeq(line, KeysKept + 1, Len(line))
                        ELSE SubSeq(line, 1, over)
                stay == IF over <= 0 THEN line
                        ELSE IF Bug("fold_newest") THEN SubSeq(line, 1, KeysKept)
                        ELSE SubSeq(line, over + 1, Len(line))
            IN
            /\ at' = t
            /\ moved' = stay
            /\ floor' = IF gone = <<>> \/ Bug("fold_forgets_floor") THEN floor
                        ELSE IF Bug("fold_first_floor") THEN gone[1][2]
                        ELSE gone[Len(gone)][2]
            /\ hist' = Append(hist, [all |-> FALSE, keys |-> K, at |-> t])
            /\ Asked

App ==
    \/ BumpAll
    \/ \E K \in SUBSET Keys : BumpKeys(K)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* The stamps data can carry: each the world showed.
Shown == {s \in Stamps : first[s] # Never}
\* A move since data stamped s was made, of a key in J or of the whole world.
MovedSince(s, J) ==
    \E i \in DOMAIN hist : i > first[s] /\ (hist[i].all \/ \E k \in J : k \in hist[i].keys)
MovedAny(s) == \E i \in DOMAIN hist : i > first[s]

\* The floor the docs promise, from the moves made: each key's last move since the whole world's.
Wholes == {i \in DOMAIN hist : hist[i].all}
LastWhole == IF Wholes = {} THEN 0 ELSE CHOOSE i \in Wholes : \A j \in Wholes : j <= i
LastOf == [k \in Keys |->
    LET is == {i \in DOMAIN hist : i > LastWhole /\ k \in hist[i].keys}
    IN IF is = {} THEN 0 ELSE hist[CHOOSE i \in is : \A j \in is : j <= i].at]
TheFloor == P!Floor(LastOf, KeysKept, IF LastWhole = 0 THEN 0 ELSE hist[LastWhole].at, Stamps)

NeverKeptWhenNot ==
    \A s \in Shown, J \in SUBSET Keys : P!NeverKeptWhenNot(J \in ans[s], MovedSince(s, J))

OnlyWhatReadKeys ==
    \A s \in Shown, J \in SUBSET Keys :
        P!OnlyWhatReadKeys(J \in ans[s], MovedSince(s, J), s < TheFloor)

FloorPutsOut == \A s \in Shown, J \in SUBSET Keys : P!FloorPutsOut(J \in ans[s], s < TheFloor)

FutureNeverFresh ==
    \A s \in Stamps, J \in SUBSET Keys :
        P!FutureNeverFresh(J \in ans[s] \/ s \in whole_ans, s > at)

AnythingMoved == \A s \in Shown : P!AnythingMoved(s \in whole_ans, MovedAny(s))

OnlyForward == [][P!OnlyForward(at, at', Len(hist') > Len(hist))]_vars

EmptyMovesNothing == [][Len(hist') = Len(hist) =>
    P!MovesNothing(<<at', floor', moved', ans', whole_ans'>>
        # <<at, floor, moved, ans, whole_ans>>)]_vars
====

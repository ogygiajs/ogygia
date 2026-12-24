---- MODULE Registry ----
\* A registry on its owners (packages/machine/src/registry.ts: add, iteration, snapshot), and the
\* owners' ends. An add is held while its owner is open and its removal has not run; one made with
\* an ended owner is refused, and its removal does nothing. A walk is the registry's own iterator,
\* one entry at a time: it gives the oldest entry held past the one it gave last, so an entry added
\* while it walks is given and one removed before it is reached is not. A snapshot is the entries
\* held, kept until the next add or removal that changes what is held: taken again with nothing
\* changed it is the same array, and a walk of it gives every entry it holds. Every step is one
\* synchronous call of the app's. The keyed registry is an anumana model (packages/machine/test/anumana/keyed-registry.anumana.ts).
EXTENDS Prelude, Planted

CONSTANTS Owners, MaxAdds

VARIABLES open, adds, walk, cached, changed

vars == <<open, adds, walk, cached, changed>>

P == INSTANCE RegistryPromise

\* No walk: `last` is the entry a walk gave last (0: none yet), `pos` how far a walk of a snapshot
\* is through its `list`, `same` whether that snapshot is the array the one before it was.
NoWalk == [kind |-> "none", list |-> <<>>, pos |-> 0, last |-> 0, same |-> FALSE]

\* The numbers of S, least first.
Sorted(S) == [i \in 1..Cardinality(S) |-> CHOOSE x \in S : Cardinality({y \in S : y < x}) = i - 1]

Init ==
    /\ open = [o \in Owners |-> TRUE]
    /\ adds = <<>>
    /\ walk = NoWalk
    /\ cached = <<>>
    /\ changed = TRUE

\* The adds the code holds, oldest first.
HeldIds == Sorted({i \in DOMAIN adds : adds[i].held})

\* add(entry, owner): held, or refused when the owner ended.
Add(o) ==
    /\ Len(adds) < MaxAdds
    /\ LET held == open[o] \/ Bug("add_to_ended") IN
       /\ adds' = Append(adds, [o |-> o, held |-> held, removed |-> FALSE])
       /\ changed' = (changed \/ held)
    /\ UNCHANGED <<open, walk, cached>>

\* The removal add gave back runs (again, it does nothing: the graph leaves that out).
Remove(i) ==
    /\ i \in DOMAIN adds /\ ~adds[i].removed
    /\ adds' = [adds EXCEPT ![i].removed = TRUE,
                            ![i].held = IF Bug("removal_noop") THEN @ ELSE FALSE]
    /\ changed' = (changed \/ (adds[i].held /\ ~Bug("snap_stale") /\ ~Bug("removal_noop")))
    /\ UNCHANGED <<open, walk, cached>>

\* The owner ends: every add of its own goes.
End(o) ==
    /\ open[o]
    /\ open' = [open EXCEPT ![o] = FALSE]
    /\ LET goes(i) == (adds[i].o = o \/ Bug("end_takes_all")) /\ adds[i].held IN
       /\ adds' = [i \in DOMAIN adds |-> IF goes(i) THEN [adds[i] EXCEPT !.held = FALSE]
                                          ELSE adds[i]]
       /\ changed' = (changed \/ \E i \in DOMAIN adds : goes(i))
    /\ UNCHANGED <<walk, cached>>

\* A walk of the registry's own iterator begins.
WalkStarts ==
    /\ walk.kind = "none"
    /\ walk' = [NoWalk EXCEPT !.kind = "live"]
    /\ UNCHANGED <<open, adds, cached, changed>>

\* What the walk may give next: held, and past the last it gave.
Left == {i \in DOMAIN adds : adds[i].held /\ i > walk.last}

\* Before in the order of each owner's entries together, the owners in turn.
ByOwner(i, j) == adds[i].o < adds[j].o \/ (adds[i].o = adds[j].o /\ i < j)

WalkNext ==
    /\ walk.kind = "live" /\ Left # {}
    /\ LET gone == {i \in DOMAIN adds : i > walk.last /\ (adds[i].held \/ adds[i].removed)}
           owned == {i \in DOMAIN adds : adds[i].held /\ (walk.last = 0 \/ ByOwner(walk.last, i))}
           next == IF Bug("walk_gives_removed") THEN CHOOSE i \in gone : \A j \in gone : i <= j
                   ELSE IF Bug("walk_by_owner") /\ owned # {}
                   THEN CHOOSE i \in owned : \A j \in owned : i = j \/ ByOwner(i, j)
                   ELSE CHOOSE i \in Left : \A j \in Left : i <= j
       IN walk' = [walk EXCEPT !.last = next]
    /\ UNCHANGED <<open, adds, cached, changed>>

WalkEnds ==
    /\ walk.kind = "live" /\ Left = {}
    /\ walk' = NoWalk
    /\ UNCHANGED <<open, adds, cached, changed>>

\* snapshot(), and a walk of the array it gives.
SnapStarts ==
    /\ walk.kind = "none"
    /\ IF changed \/ Bug("snap_always_copies")
       THEN cached' = HeldIds
       ELSE UNCHANGED cached
    /\ changed' = FALSE
    /\ walk' = [NoWalk EXCEPT !.kind = "snap", !.list = cached',
                              !.same = ~(changed \/ Bug("snap_always_copies"))]
    /\ UNCHANGED <<open, adds>>

SnapNext ==
    /\ walk.kind = "snap" /\ walk.pos < Len(walk.list)
    /\ LET next == walk.list[walk.pos + 1]
           skip == Bug("snap_live") /\ ~adds[next].held
       IN walk' = [walk EXCEPT !.pos = @ + 1, !.last = IF skip THEN @ ELSE next]
    /\ UNCHANGED <<open, adds, cached, changed>>

SnapEnds ==
    /\ walk.kind = "snap" /\ walk.pos = Len(walk.list)
    /\ walk' = NoWalk
    /\ UNCHANGED <<open, adds, cached, changed>>

App ==
    \/ \E o \in Owners : Add(o)
    \/ \E i \in 1..MaxAdds : Remove(i)
    \/ \E o \in Owners : End(o)
    \/ WalkStarts
    \/ WalkNext
    \/ WalkEnds
    \/ SnapStarts
    \/ SnapNext
    \/ SnapEnds

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* What the docs promise is held: the adds whose owner is open and whose removal has not run.
Promised == Sorted({i \in DOMAIN adds : open[adds[i].o] /\ ~adds[i].removed})

HeldWhileOpen ==
    \A i \in DOMAIN adds : P!HeldWhileOpen(adds[i].held, open[adds[i].o], adds[i].removed)

Gives == walk.kind = "live" /\ walk'.kind = "live" /\ walk'.last # walk.last

InAddOrder == [][Gives => P!InAddOrder(walk.last, walk'.last)]_vars

WalkSafe ==
    [][Gives => P!WalkSafe(open[adds[walk'.last].o] /\ ~adds[walk'.last].removed)]_vars

Snaps == walk.kind = "none" /\ walk'.kind = "snap"

SnapshotNow == [][Snaps => P!SnapshotNow(walk'.list, Promised)]_vars

\* Each step of a walk of a snapshot gives the next entry it holds.
NotCutShort ==
    [][(walk.kind = "snap" /\ walk'.pos > walk.pos)
        => P!NotCutShort(<<walk'.last>>, <<walk.list[walk'.pos]>>)]_vars

CopiesNothing == [][Snaps => P!CopiesNothing(changed, walk'.same)]_vars
====

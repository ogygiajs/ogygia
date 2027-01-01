---- MODULE KeyedRegistry ----
\* A keyed registry on its owners (packages/machine/src/registry.ts: registry.keyed, set, get,
\* entries), and the owners' ends. A set holds its value under its key while its owner is open,
\* replacing what the key held, and moves the key to the back of the order; one made with an ended
\* owner is refused, and the key keeps what it held. A removal or an owner's end lets a key go
\* only while the key still holds what that set made. Every step is one synchronous call of the
\* app's. The registry of entries is Registry.
EXTENDS Prelude, Planted

CONSTANTS Owners, Keys, MaxSets

VARIABLES open, sets, kv, korder

vars == <<open, sets, kv, korder>>

P == INSTANCE RegistryPromise

\* s without x.
Without(s, x) == SelectSeq(s, LAMBDA y : y # x)

Init ==
    /\ open = [o \in Owners |-> TRUE]
    /\ sets = <<>>
    /\ kv = [k \in Keys |-> 0]
    /\ korder = <<>>

\* set(key, value, owner): held under the key, or refused when the owner ended.
Set(k, o) ==
    /\ Len(sets) < MaxSets
    /\ sets' = Append(sets, [k |-> k, o |-> o, removed |-> FALSE, refused |-> ~open[o]])
    /\ IF open[o] \/ Bug("set_after_end")
       THEN /\ kv' = [kv EXCEPT ![k] = Len(sets) + 1]
            /\ korder' = IF Bug("reset_keeps_place") /\ kv[k] # 0 THEN korder
                         ELSE Append(Without(korder, k), k)
       ELSE UNCHANGED <<kv, korder>>
    /\ UNCHANGED open

\* The removal a set gave back runs: the key goes only while it holds what that set made.
Remove(j) ==
    /\ j \in DOMAIN sets /\ ~sets[j].removed
    /\ sets' = [sets EXCEPT ![j].removed = TRUE]
    /\ LET k == sets[j].k
           goes == kv[k] = j \/ (Bug("old_removal_takes_new") /\ kv[k] # 0 /\ ~sets[j].refused)
       IN /\ kv' = IF goes THEN [kv EXCEPT ![k] = 0] ELSE kv
          /\ korder' = IF goes THEN Without(korder, k) ELSE korder
    /\ UNCHANGED open

\* Some set of o's under k was not refused.
EverSet(k, o) == \E j \in DOMAIN sets : sets[j].k = k /\ sets[j].o = o /\ ~sets[j].refused

\* The owner ends: every key whose definition is its own goes.
End(o) ==
    /\ open[o]
    /\ open' = [open EXCEPT ![o] = FALSE]
    /\ LET goes(k) == IF Bug("end_takes_key") THEN kv[k] # 0 /\ EverSet(k, o)
                      ELSE kv[k] # 0 /\ sets[kv[k]].o = o
       IN /\ kv' = [k \in Keys |-> IF goes(k) THEN 0 ELSE kv[k]]
          /\ korder' = SelectSeq(korder, LAMBDA k : ~goes(k))
    /\ UNCHANGED sets

App ==
    \/ \E k \in Keys, o \in Owners : Set(k, o)
    \/ \E j \in 1..MaxSets : Remove(j)
    \/ \E o \in Owners : End(o)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* The newest set of k that was not refused (0: none).
Newest(k) ==
    LET js == {j \in DOMAIN sets : sets[j].k = k /\ ~sets[j].refused}
    IN IF js = {} THEN 0 ELSE CHOOSE j \in js : \A x \in js : x <= j

KeyHolds ==
    \A k \in Keys :
        LET j == Newest(k) IN
        P!KeyHolds(kv[k], j, j # 0 /\ open[sets[j].o] /\ ~sets[j].removed)

LastSetOrder ==
    LET held == {k \in Keys : kv[k] # 0}
        by_set == [i \in 1..Cardinality(held) |->
                      CHOOSE k \in held : Cardinality({x \in held : kv[x] < kv[k]}) = i - 1]
    IN P!LastSetOrder(korder, by_set)
====

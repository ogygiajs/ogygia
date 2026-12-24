---- MODULE Cache ----
\* One cache (packages/machine/src/cache.ts: set, get, peek, delete, clear, the owner's end, the
\* age timer), what it holds and what it lets go, each value weighing 1, `pinned` true of the
\* values of a key in Pinned, every value set with a stamp. `held` is what it holds, least
\* recently used first: each value and whether it is past its age. A set replaces what its key
\* holds (noticed 'delete'), unless the key holds a value not past its age made at a newer stamp;
\* past `max` the values past their age other than the key's go first ('age'), then the least
\* recently used that are not the key's and not pinned ('size'). When those not pinned cannot
\* make the room, the set answers false: none goes for size and what the key held stays, but what
\* went for age stays gone. A get of a value not past its age is a use; a peek is not. Time
\* passing puts a value past its age, and the age timer then lets every value past its age go.
\* The owner's end lets every value go ('end'), and an ended cache refuses every set. `last` is
\* what the last step let go, in order, each with why. The notices, the app's code they call and
\* what it does there are CacheNotices.
EXTENDS Prelude, Planted

CONSTANTS Keys, Pinned, Max, MaxSets, MaxStamp

VARIABLES made, held, uses, last, ended, ans

vars == <<made, held, uses, last, ended, ans>>

P == INSTANCE CachePromise

Stamps == 0..MaxStamp

Init ==
    /\ made = <<>>
    /\ held = <<>>
    /\ uses = <<>>
    /\ last = <<>>
    /\ ended = FALSE
    /\ ans = "none"

KeyOf(v) == made[v].k
\* The place in `held` of k's value (0: none).
At(k) == IF \E i \in DOMAIN held : KeyOf(held[i].v) = k
         THEN CHOOSE i \in DOMAIN held : KeyOf(held[i].v) = k ELSE 0
Notices(s, why) == [i \in DOMAIN s |-> [v |-> s[i].v, why |-> why]]
\* k moved to the back of the order it was used in.
Used(u, k) == Append(SelectSeq(u, LAMBDA x : x # k), k)
\* The keys of what h holds, in the order u has them.
UsesOf(u, h) == SelectSeq(u, LAMBDA x : \E j \in DOMAIN h : KeyOf(h[j].v) = x)
Rev(s) == [i \in 1..Len(s) |-> s[Len(s) - i + 1]]

\* set(key, value, { stamp }): a new value of k, made at stamp s.
Set(k, s) ==
    /\ Len(made) < MaxSets
    /\ LET v == Len(made) + 1
           i == At(k)
           newer == i # 0 /\ ~held[i].aged /\ made[held[i].v].st > s
           over == Len(held) - (IF i = 0 THEN 0 ELSE 1) + 1 - Max
           aged == SelectSeq(held, LAMBDA e : e.aged /\ KeyOf(e.v) # k)
           rest == IF over > 0 /\ ~Bug("size_before_age")
                   THEN SelectSeq(held, LAMBDA e : e \notin Range(aged)) ELSE held
           swept == IF over > 0 /\ ~Bug("size_before_age") THEN aged ELSE <<>>
           may(e) == KeyOf(e.v) # k /\ (e.v \notin {x \in DOMAIN made : made[x].pin}
                                         \/ Bug("size_takes_pinned"))
           cs == LET c == SelectSeq(rest, may) IN IF Bug("mru_first") THEN Rev(c) ELSE c
           n == over - Len(swept)
           \* only pinned values could make the room
           pinned_only == n > Len(cs)
           go == IF n <= 0 THEN <<>>
                 ELSE IF pinned_only THEN cs
                 ELSE IF Bug("no_room") THEN <<>> ELSE SubSeq(cs, 1, n)
           kept == SelectSeq(rest, LAMBDA e : e \notin Range(go))
           old == SelectSeq(kept, LAMBDA e : KeyOf(e.v) = k)
       IN
       /\ made' = Append(made, [k |-> k, st |-> s, pin |-> k \in Pinned])
       /\ IF (ended /\ ~Bug("set_after_end")) \/ (newer /\ ~Bug("stamp_ignored"))
          THEN /\ ans' = "false"
               /\ IF Bug("refused_drops_own") /\ i # 0
                  THEN /\ held' = SelectSeq(held, LAMBDA e : KeyOf(e.v) # k)
                       /\ uses' = SelectSeq(uses, LAMBDA x : x # k)
                       /\ last' = <<[v |-> held[i].v, why |-> "delete"]>>
                  ELSE /\ last' = <<>>
                       /\ UNCHANGED <<held, uses>>
          ELSE IF (pinned_only \/ (n > 0 /\ Bug("refuses_with_room")))
                  /\ ~Bug("keeps_over_pinned")
          THEN /\ ans' = "false"
               /\ held' = rest
               /\ uses' = UsesOf(uses, rest)
               /\ last' = Notices(swept, "age")
          ELSE IF go # <<>> /\ Bug("refused_sizes")
          THEN /\ ans' = "false"
               /\ held' = kept
               /\ uses' = UsesOf(uses, kept)
               /\ last' = Notices(swept, "age") \o Notices(go, "size")
          ELSE /\ ans' = "true"
               /\ held' = Append(SelectSeq(kept, LAMBDA e : KeyOf(e.v) # k),
                                 [v |-> v, aged |-> FALSE])
               /\ uses' = Used(UsesOf(uses, kept), k)
               /\ last' = Notices(swept, "age") \o Notices(go, "size") \o Notices(old, "delete")
    /\ UNCHANGED ended

\* get(key) of a value not past its age: a use.
Get(k) ==
    /\ At(k) # 0 /\ ~held[At(k)].aged
    /\ held' = IF Bug("get_no_use") THEN held
               ELSE Append(SelectSeq(held, LAMBDA e : KeyOf(e.v) # k), held[At(k)])
    /\ uses' = Used(uses, k)
    /\ ans' = "got"
    /\ last' = <<>>
    /\ UNCHANGED <<made, ended>>

\* peek(key): no use.
Peek(k) ==
    /\ At(k) # 0 /\ ~held[At(k)].aged
    /\ IF Bug("peek_uses")
       THEN held' = Append(SelectSeq(held, LAMBDA e : KeyOf(e.v) # k), held[At(k)])
       ELSE UNCHANGED held
    /\ UNCHANGED <<made, uses, last, ended, ans>>

\* delete(key).
Delete(k) ==
    /\ At(k) # 0
    /\ held' = SelectSeq(held, LAMBDA e : KeyOf(e.v) # k)
    /\ uses' = SelectSeq(uses, LAMBDA x : x # k)
    /\ last' = <<[v |-> held[At(k)].v, why |-> "delete"]>>
    /\ UNCHANGED <<made, ended, ans>>

\* clear(): every value, oldest first.
Clear ==
    /\ held # <<>>
    /\ held' = <<>>
    /\ uses' = <<>>
    /\ last' = Notices(held, "delete")
    /\ UNCHANGED <<made, ended, ans>>

\* The owner ends: every value goes, oldest first.
End ==
    /\ ~ended
    /\ ended' = TRUE
    /\ held' = <<>>
    /\ uses' = <<>>
    /\ last' = Notices(held, "end")
    /\ UNCHANGED <<made, ans>>

\* Time passes: k's value is past its age.
Ages(k) ==
    /\ At(k) # 0 /\ ~held[At(k)].aged
    /\ held' = [held EXCEPT ![At(k)].aged = TRUE]
    /\ last' = <<>>
    /\ UNCHANGED <<made, uses, ended, ans>>

App ==
    \/ \E k \in Keys, s \in Stamps : Set(k, s)
    \/ \E k \in Keys : Get(k)
    \/ \E k \in Keys : Peek(k)
    \/ \E k \in Keys : Delete(k)
    \/ Clear
    \/ End
    \/ \E k \in Keys : Ages(k)

Expired == {i \in DOMAIN held : held[i].aged}

\* The age timer fires: every value past its age goes.
Sweep ==
    /\ Expired # {} /\ ~Bug("timer_never_set")
    /\ held' = SelectSeq(held, LAMBDA e : ~e.aged)
    /\ uses' = UsesOf(uses, held')
    /\ last' = Notices(SelectSeq(held, LAMBDA e : e.aged), "age")
    /\ UNCHANGED <<made, ended, ans>>

\* What the cache owes: its timer lets go what is past its age.
Owers == {"timer"}
Busy(o) == Expired # {}
OwedBy(o) == Sweep

Bounded == P!Bounded(Len(held), Max)

\* What went for size in a step.
ForSize == {last'[i].v : i \in {j \in DOMAIN last' : last'[j].why = "size"}}

ExpiredFirst == [][P!ExpiredFirst(ForSize # {}, Expired' # {})]_vars

\* Each value that went for size was used before every value it could have gone in place of that
\* stays: held before, not pinned, not of the key being set.
LeastRecentFirst ==
    [][\A v \in ForSize :
        P!LeastRecentFirst(Pos(uses, KeyOf(v)),
            {Pos(uses, KeyOf(held'[j].v)) : j \in {x \in DOMAIN held' :
                held'[x].v <= Len(made) /\ KeyOf(held'[x].v) # made'[Len(made')].k
                /\ ~made[held'[x].v].pin}})]_vars

PinnedStays == [][\A v \in ForSize : P!PinnedStays(TRUE, made[v].pin)]_vars

\* What each set answered: refused, it let none go for size and what its key held stays; kept
\* whenever the values past their age and those not pinned, other than its key's, make the room,
\* unless the cache ended or its key holds a newer value.
SetsAnswered ==
    [][Len(made') > Len(made)
        => LET k == made'[Len(made')].k
               i == At(k)
               kept == ans' = "true"
               barred == ended \/ (i # 0 /\ ~held[i].aged
                                   /\ made[held[i].v].st > made'[Len(made')].st)
               over == Len(held) - (IF i = 0 THEN 0 ELSE 1) + 1 - Max
               can == Cardinality({j \in DOMAIN held : KeyOf(held[j].v) # k
                                    /\ (held[j].aged \/ ~made[held[j].v].pin)})
           IN /\ P!Refused(kept, ForSize # {},
                            i = 0 \/ \E j \in DOMAIN held' : held'[j].v = held[i].v)
              /\ (~barred => P!KeptWhenRoom(over <= can, kept))]_vars

\* A set whose value took its key's place.
NeverOlder ==
    [][(Len(made') > Len(made) /\ ans' = "true")
        => LET k == made'[Len(made')].k
               i == At(k)
           IN P!NeverOlder(TRUE, i # 0 /\ ~held[i].aged
                                 /\ made[held[i].v].st > made'[Len(made')].st)]_vars

KeepsNothing == P!KeepsNothing(ended, Len(held))
====

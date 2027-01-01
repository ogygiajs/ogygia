---- MODULE CacheNotices ----
\* One cache's notices (packages/machine/src/cache.ts: onEvict, and the set, delete, clear and
\* owner's end that let values go), each value weighing 1. `held` is what it holds, least
\* recently used first. A set of a new value replaces what its key holds (noticed 'delete'), past
\* `max` letting the least recently used go ('size'); the same value set again stays and is used.
\* Each value that goes is queued as a notice, and the call that queued them tells them, in order,
\* before it returns: each a call into the app's code, where the app may set, delete, clear or end
\* the cache (what that lets go is queued behind the notices already due), then the notice returns
\* or throws (reported, and the rest still run). What goes, when and why, ages and pins are Cache.
EXTENDS Prelude, Planted

CONSTANTS Keys, Max, MaxSets

VARIABLES made, held, due, note, fn, went, heard, threw, said, ended

vars == <<made, held, due, note, fn, went, heard, threw, said, ended>>

P == INSTANCE CachePromise

NoNote == [v |-> 0, why |-> "none"]

Init ==
    /\ made = <<>>
    /\ held = <<>>
    /\ due = <<>>
    /\ note = NoNote
    /\ fn = "none"
    /\ went = <<>>
    /\ heard = <<>>
    /\ threw = 0
    /\ said = 0
    /\ ended = FALSE

\* The value k holds (0: none).
ValueOf(k) == IF \E i \in DOMAIN held : made[held[i]] = k
              THEN held[CHOOSE i \in DOMAIN held : made[held[i]] = k] ELSE 0
Notices(s, why) == [i \in DOMAIN s |-> [v |-> s[i], why |-> why]]

\* The app acts at the top, or inside a notice.
AppActs == fn = "none" \/ note # NoNote

\* Values let go, queued as notices: a call at the top tells them before it returns; one made
\* inside a notice leaves them behind those already due.
Queue(list) ==
    /\ went' = went \o list
    /\ due' = IF Bug("nested_tell") /\ note # NoNote THEN list \o due ELSE due \o list
    /\ fn' = IF fn = "none" /\ list # <<>> THEN "tell" ELSE fn

\* set(key, value) of a new value of k.
Set(k) ==
    /\ AppActs /\ ~ended /\ Len(made) < MaxSets
    /\ LET v == Len(made) + 1
           old == ValueOf(k)
           others == SelectSeq(held, LAMBDA x : x # old)
           n == Len(others) + 1 - Max
           go == IF n > 0 THEN SubSeq(others, 1, n) ELSE <<>>
       IN
       /\ made' = Append(made, k)
       /\ held' = Append(SubSeq(others, Len(go) + 1, Len(others)), v)
       /\ Queue(Notices(go, "size") \o IF old = 0 THEN <<>> ELSE <<[v |-> old, why |-> "delete"]>>)
    /\ UNCHANGED <<note, heard, threw, said, ended>>

\* What was told and what is due are the values that went: a set again queues no notice.
Owing == Len(heard) + Len(due) = Len(went)

\* set(key, value) of the value k holds: it stays, and is used.
SetAgain(k) ==
    /\ AppActs /\ ValueOf(k) # 0 /\ Owing
    /\ held' = Append(SelectSeq(held, LAMBDA x : x # ValueOf(k)), ValueOf(k))
    /\ IF Bug("again_noticed")
       THEN /\ due' = due \o <<[v |-> ValueOf(k), why |-> "delete"]>>
            /\ fn' = IF fn = "none" THEN "tell" ELSE fn
       ELSE UNCHANGED <<due, fn>>
    /\ UNCHANGED <<made, note, went, heard, threw, said, ended>>

\* delete(key).
Delete(k) ==
    /\ AppActs /\ ValueOf(k) # 0
    /\ held' = SelectSeq(held, LAMBDA x : x # ValueOf(k))
    /\ Queue(<<[v |-> ValueOf(k), why |-> "delete"]>>)
    /\ UNCHANGED <<made, note, heard, threw, said, ended>>

\* clear(): every value, oldest first.
Clear ==
    /\ AppActs /\ held # <<>>
    /\ held' = <<>>
    /\ Queue(Notices(held, "delete"))
    /\ UNCHANGED <<made, note, heard, threw, said, ended>>

\* The owner ends: every value goes, oldest first.
End ==
    /\ AppActs /\ ~ended
    /\ ended' = TRUE
    /\ held' = <<>>
    /\ Queue(Notices(held, "end"))
    /\ UNCHANGED <<made, note, heard, threw, said>>

App ==
    \/ \E k \in Keys : Set(k)
    \/ \E k \in Keys : SetAgain(k)
    \/ \E k \in Keys : Delete(k)
    \/ Clear
    \/ End

\* The next notice due is told: a call into the app's code.
NoticeStarts ==
    /\ fn = "tell" /\ note = NoNote /\ due # <<>>
    /\ note' = IF Bug("tell_newest_first") THEN due[Len(due)] ELSE Head(due)
    /\ due' = IF Bug("tell_newest_first") THEN SubSeq(due, 1, Len(due) - 1) ELSE Tail(due)
    /\ heard' = Append(heard, note')
    /\ UNCHANGED <<made, held, fn, went, threw, said, ended>>

\* The notice returns, or throws: reported, and the rest still run.
NoticeEnds(throws) ==
    /\ note # NoNote
    /\ note' = NoNote
    /\ threw' = IF throws THEN threw + 1 ELSE threw
    /\ said' = IF throws /\ ~Bug("throw_unsaid") THEN said + 1 ELSE said
    /\ due' = IF throws /\ Bug("throw_stops_rest") THEN <<>> ELSE due
    /\ fn' = IF throws /\ Bug("throw_ends_call") THEN "none" ELSE fn
    /\ UNCHANGED <<made, held, went, heard, ended>>

\* Every notice due was told: the call that told them returns.
TellEnds ==
    /\ fn = "tell" /\ note = NoNote /\ due = <<>>
    /\ fn' = "none"
    /\ UNCHANGED <<made, held, due, note, went, heard, threw, said, ended>>

\* What the cache owes: each notice it queued is told and returns, and the call that tells them
\* returns.
Owers == {"tell"}
Busy(o) == fn # "none" \/ due # <<>>
OwedBy(o) == NoticeStarts \/ (\E throws \in BOOLEAN : NoticeEnds(throws)) \/ TellEnds

HeardInOrder == P!HeardInOrder(heard, went)

\* The places in `went`: each value made leaves at most once.
Places == 1..MaxSets

AllHeard == \A n \in Places : P!Went(went, heard, n) ~> P!Heard(went, heard, n)

SaidOnce == P!SaidOnce(said, threw)
====

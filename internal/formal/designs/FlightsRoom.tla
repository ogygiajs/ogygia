---- MODULE FlightsRoom ----
\* The keys of one flights and the room their kept answers share (packages/machine/src/flights.ts:
\* get, `_land`, `_trim`; packages/machine/src/flights-full.ts: `weigh`). Each key holds a flight
\* out, a kept answer, or both (a fresh flight beside the kept one). An answer lands with a weight
\* and is kept or not (`keep`); time passing puts every kept answer past its time. An answer kept
\* past `max` makes room: the expired with no flight beside them go first, then the least recently
\* used with no flight beside them, until the total is within `max`. A get of an answer kept and not
\* past its time is a use; so is an answer kept as it lands. Besides its caller's gets, the app
\* revalidates: a fresh get nobody waits on, of a key that keeps an answer. Callers bring no
\* signal, and no flight fails: those, retries and priorities are Flights, one key alone; the world
\* is FlightsWorld.
EXTENDS Prelude, Planted

CONSTANTS Keys, Callers, Max

KeySet == 1..Keys
Weights == 1..(Max + 1)

VARIABLES fl, wt, exp, order, uses, caller, on, last

vars == <<fl, wt, exp, order, uses, caller, on, last>>

P == INSTANCE FlightsRoomPromise

None == [k |-> 0, w |-> 0, aged |-> {}, room |-> {}]

Init ==
    /\ fl = [k \in KeySet |-> FALSE]
    /\ wt = [k \in KeySet |-> 0]
    /\ exp = [k \in KeySet |-> FALSE]
    /\ order = <<>>
    /\ uses = <<>>
    /\ caller = [c \in Callers |-> "idle"]
    /\ on = [c \in Callers |-> 0]
    /\ last = None

\* The keys that hold a kept answer (its weight is more than 0).
Held == {k \in KeySet : wt[k] > 0}
\* The total weight the keys in S keep, by weights w.
WeightOf(S, w) == Cardinality({p \in S \X Weights : p[2] <= w[p[1]]})
\* k moved to the back of the order it was used in; the keys in S taken out of it.
Used(u, k) == Append(SelectSeq(u, LAMBDA x : x # k), k)
Out(u, S) == SelectSeq(u, LAMBDA x : x \notin S)
Waiting(k) == {c \in Callers : caller[c] = "waiting" /\ on[c] = k}

\* Caller c gets key k, fresh or not. A plain get joins the flight out, else gives the answer kept
\* (a use) when it is not past its time, else starts a flight; an answer past its time with no
\* flight beside it goes as the get reads it. A fresh get starts a flight beside the kept answer,
\* and ends the flight out (its callers get STALE).
Gets(c, k, fresh) ==
    /\ caller[c] = "idle"
    /\ on' = [on EXCEPT ![c] = k]
    /\ last' = None
    /\ CASE fl[k] /\ ~fresh ->
              /\ caller' = [caller EXCEPT ![c] = "waiting"]
              /\ UNCHANGED <<fl, wt, exp, order, uses>>
         [] ~fl[k] /\ wt[k] > 0 /\ (~exp[k] \/ Bug("expired_given")) /\ ~fresh ->
              /\ caller' = [caller EXCEPT ![c] = "answered"]
              /\ order' = IF Bug("use_not_counted") THEN order ELSE Used(order, k)
              /\ uses' = Used(uses, k)
              /\ UNCHANGED <<fl, wt, exp>>
         [] OTHER ->
              /\ fl' = [fl EXCEPT ![k] = TRUE]
              /\ caller' = [d \in Callers |->
                     IF d = c THEN "waiting"
                     ELSE IF d \in Waiting(k) THEN "stale"
                     ELSE caller[d]]
              /\ IF ~fl[k] /\ wt[k] > 0 /\ exp[k]
                 THEN /\ wt' = [wt EXCEPT ![k] = 0]
                      /\ exp' = [exp EXCEPT ![k] = FALSE]
                      /\ order' = Out(order, {k})
                      /\ uses' = Out(uses, {k})
                 ELSE UNCHANGED <<wt, exp, order, uses>>

\* The app revalidates key k: a fresh get nobody waits on, of a key that keeps an answer and has no
\* flight out, kept and not past its time (a get finds one past its time gone). A flight starts
\* beside the kept answer.
Revalidates(k) ==
    /\ wt[k] > 0 /\ ~exp[k] /\ ~fl[k]
    /\ fl' = [fl EXCEPT ![k] = TRUE]
    /\ last' = None
    /\ UNCHANGED <<wt, exp, order, uses, caller, on>>

\* The keys let go to make room once key k kept an answer (`w2` the weights then, `ord` the order
\* of use): the expired with no flight beside them, then the least recently used with no flight
\* beside them, until the total is within `max`.
Trim(k, w2, ord) ==
    LET kept2 == {j \in KeySet : w2[j] > 0}
        free == {j \in kept2 : j = k \/ ~fl[j] \/ Bug("beside_goes")}
        aged == IF WeightOf(kept2, w2) > Max /\ ~Bug("size_before_age")
                THEN {j \in free : exp[j] /\ j # k} ELSE {}
        left == kept2 \ aged
        cs0 == SelectSeq(ord, LAMBDA j : j \in free \ aged)
        cs == IF Bug("mru_goes") THEN [i \in 1..Len(cs0) |-> cs0[Len(cs0) - i + 1]] ELSE cs0
        fits(n) == WeightOf(left \ Range(SubSeq(cs, 1, n)), w2) <= Max
        n == IF Bug("no_trim") THEN 0
             ELSE IF \E m \in 0..Len(cs) : fits(m)
             THEN CHOOSE m \in 0..Len(cs) : fits(m) /\ \A q \in 0..(m - 1) : ~fits(q)
             ELSE Len(cs)
    IN [aged |-> aged, room |-> Range(SubSeq(cs, 1, n))]

\* Key k's flight lands with an answer of weight w, kept or not. Its callers get it. Kept (a use),
\* past `max` room is made; not kept (no keep, or heavier than `max`), the key goes back to what it
\* kept before.
Lands(k, w, keep) ==
    /\ fl[k]
    /\ ~(Bug("beside_never_lands") /\ wt[k] > 0)
    /\ LET w2 == [wt EXCEPT ![k] = w]
           ord == Used(order, k)
           t == Trim(k, w2, ord)
           gone == t.aged \cup t.room
       IN
       /\ fl' = [fl EXCEPT ![k] = FALSE]
       /\ caller' = [c \in Callers |-> IF c \in Waiting(k) THEN "answered" ELSE caller[c]]
       /\ IF keep /\ (w <= Max \/ Bug("heavy_kept"))
          THEN /\ wt' = [j \in KeySet |-> IF j \in gone THEN 0 ELSE w2[j]]
               /\ exp' = [j \in KeySet |-> IF j \in gone \/ j = k THEN FALSE ELSE exp[j]]
               /\ order' = Out(ord, gone)
               /\ uses' = Out(Used(uses, k), gone)
               /\ last' = [k |-> k, w |-> w, aged |-> t.aged, room |-> t.room]
          ELSE /\ last' = [None EXCEPT !.k = k, !.w = w]
               /\ UNCHANGED <<wt, exp, order, uses>>
    /\ UNCHANGED on

\* Time passes a keep: every answer kept is past its time.
Passes ==
    /\ \E k \in Held : ~exp[k]
    /\ exp' = [k \in KeySet |-> wt[k] > 0]
    /\ last' = None
    /\ UNCHANGED <<fl, wt, order, uses, caller, on>>

\* A caller that heard its answer asks again.
AsksAgain(c) ==
    /\ caller[c] \in {"answered", "stale"}
    /\ caller' = [caller EXCEPT ![c] = "idle"]
    /\ on' = [on EXCEPT ![c] = 0]
    /\ last' = None
    /\ UNCHANGED <<fl, wt, exp, order, uses>>

App ==
    \/ \E c \in Callers, k \in KeySet, fresh \in BOOLEAN : Gets(c, k, fresh)
    \/ \E k \in KeySet : Revalidates(k)
    \/ Passes
    \/ \E c \in Callers : AsksAgain(c)

\* What each key is owed: the work of its flight out ends with an answer.
Owers == KeySet
Busy(k) == fl[k]
OwedBy(k) == \E w \in Weights, keep \in BOOLEAN : Lands(k, w, keep)

WithinMax == P!WithinMax(WeightOf(Held, wt), Max)

CallerHears == \A c \in Callers : ~P!Heard(caller[c] = "waiting") ~> P!Heard(caller[c] = "waiting")

\* An answer heavier than `max` is not kept, and lets nothing go.
TooHeavy == [][(last'.k # 0 /\ last'.w > Max) => P!NotKept(wt' = wt)]_vars

\* Room is made from the expired first.
ExpiredFirst == [][P!ExpiredFirst(last'.room # {},
    \E j \in KeySet : wt'[j] > 0 /\ exp'[j] /\ ~fl'[j] /\ j # last'.k)]_vars

\* Each key let go for room was used before every key that could have gone in its place and stays:
\* kept with no flight beside it.
LeastRecentFirst == [][\A e \in last'.room :
    P!LeastRecentFirst(Pos(Used(uses, last'.k), e),
        {Pos(Used(uses, last'.k), j) : j \in {i \in KeySet : wt'[i] > 0 /\ ~fl'[i]}})]_vars

\* A kept answer beside a flight out stays while that flight is out.
KeptBeside == [][\A k \in KeySet :
    (wt[k] > 0 /\ fl[k] /\ fl'[k]) => P!KeptStays(wt'[k] = wt[k])]_vars

\* A get answers from what is kept only while it is not past its time.
NotPastItsTime == [][\A c \in Callers :
    (caller[c] = "idle" /\ caller'[c] = "answered") => P!InTime(~exp[on'[c]])]_vars
====

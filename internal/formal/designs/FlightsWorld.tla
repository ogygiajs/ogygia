---- MODULE FlightsWorld ----
\* The keys of one flights made in a keyed world (packages/machine/src/flights-full.ts: `world`,
\* `touches`, `_moved`, `_current`; packages/machine/src/flights.ts: get, `_land`, the drop a move
\* makes). Each key holds a flight out, a kept answer, or both (a fresh flight beside the kept
\* one). An answer lands touching a world key or none, and is kept or not; time passing puts every
\* kept answer past its time. A move of a world key is a drop (by predicate) of the kept answers
\* that touch it, each with the flight beside it, and of every answer past its time with no flight
\* beside it (a drop lets those go); a flight out with nothing kept, or beside an answer the move
\* leaves, goes on, and its answer is STALE for its callers and never kept when it touches a key
\* that moved while it was out. A move of the whole world drops everything. Besides its caller's
\* gets, the app revalidates: a fresh get nobody waits on, of a key that keeps an answer. Callers
\* bring no signal, and no flight fails; the room kept answers share is FlightsRoom.
EXTENDS Prelude, Planted

CONSTANTS Keys, Callers, WKeys

KeySet == 1..Keys
WorldKeys == 1..WKeys
\* What an answer touches: a world key, or none (0).
Touches == 0..WKeys

VARIABLES fl, kept, tch, exp, mv, caller, on, last

vars == <<fl, kept, tch, exp, mv, caller, on, last>>

P == INSTANCE FlightsWorldPromise

None == [kind |-> "none", k |-> 0, x |-> 0, moved |-> FALSE]

Init ==
    /\ fl = [k \in KeySet |-> FALSE]
    /\ kept = [k \in KeySet |-> FALSE]
    /\ tch = [k \in KeySet |-> 0]
    /\ exp = [k \in KeySet |-> FALSE]
    /\ mv = [k \in KeySet |-> {}]
    /\ caller = [c \in Callers |-> "idle"]
    /\ on = [c \in Callers |-> 0]
    /\ last = None

Waiting(k) == {c \in Callers : caller[c] = "waiting" /\ on[c] = k}
\* The keys in S keep nothing.
Unkept(S) ==
    /\ kept' = [k \in KeySet |-> kept[k] /\ k \notin S]
    /\ tch' = [k \in KeySet |-> IF k \in S THEN 0 ELSE tch[k]]
    /\ exp' = [k \in KeySet |-> exp[k] /\ k \notin S]

\* Caller c gets key k, fresh or not. A plain get joins the flight out, else gives the answer kept
\* when it is not past its time, else starts a flight; an answer past its time with no flight
\* beside it goes as the get reads it. A fresh get starts a flight beside the kept answer, and ends
\* the flight out (its callers get STALE). A flight starts in the world as it is now.
Gets(c, k, fresh) ==
    /\ caller[c] = "idle"
    /\ on' = [on EXCEPT ![c] = k]
    /\ last' = None
    /\ CASE fl[k] /\ ~fresh ->
              /\ caller' = [caller EXCEPT ![c] = "waiting"]
              /\ UNCHANGED <<fl, kept, tch, exp, mv>>
         [] ~fl[k] /\ kept[k] /\ ~exp[k] /\ ~fresh ->
              /\ caller' = [caller EXCEPT ![c] = "answered"]
              /\ UNCHANGED <<fl, kept, tch, exp, mv>>
         [] OTHER ->
              /\ fl' = [fl EXCEPT ![k] = TRUE]
              /\ mv' = [mv EXCEPT ![k] = {}]
              /\ caller' = [d \in Callers |->
                     IF d = c THEN "waiting"
                     ELSE IF d \in Waiting(k) THEN "stale"
                     ELSE caller[d]]
              /\ IF ~fl[k] /\ kept[k] /\ exp[k]
                 THEN Unkept({k})
                 ELSE UNCHANGED <<kept, tch, exp>>

\* The app revalidates key k: a fresh get nobody waits on, of a key that keeps an answer and has no
\* flight out, kept and not past its time (a get finds one past its time gone). A flight starts
\* beside the kept answer.
Revalidates(k) ==
    /\ kept[k] /\ ~exp[k] /\ ~fl[k]
    /\ fl' = [fl EXCEPT ![k] = TRUE]
    /\ mv' = [mv EXCEPT ![k] = {}]
    /\ last' = None
    /\ UNCHANGED <<kept, tch, exp, caller, on>>

\* Key k's flight lands with an answer that touches x, kept or not. Its callers get it, unless x
\* moved while it was out: then they get STALE and it is never kept. Not kept, the key goes back to
\* what it kept before.
Lands(k, x, keep) ==
    /\ fl[k]
    /\ ~(Bug("moved_never_lands") /\ mv[k] # {})
    /\ LET moved == x \in mv[k]
       IN
       /\ fl' = [fl EXCEPT ![k] = FALSE]
       /\ caller' = [c \in Callers |->
              IF c \in Waiting(k)
              THEN (IF moved /\ ~Bug("moved_answer_given") THEN "stale" ELSE "answered")
              ELSE caller[c]]
       /\ IF keep /\ (~moved \/ Bug("moved_answer_kept"))
          THEN /\ kept' = [kept EXCEPT ![k] = TRUE]
               /\ tch' = [tch EXCEPT ![k] = x]
               /\ exp' = [exp EXCEPT ![k] = FALSE]
          ELSE UNCHANGED <<kept, tch, exp>>
       /\ last' = [None EXCEPT !.kind = "land", !.k = k, !.x = x, !.moved = moved]
    /\ UNCHANGED <<mv, on>>

\* Time passes a keep: every answer kept is past its time.
Passes ==
    /\ \E k \in KeySet : kept[k] /\ ~exp[k]
    /\ exp' = kept
    /\ last' = None
    /\ UNCHANGED <<fl, kept, tch, mv, caller, on>>

\* World key x moves: a drop of every key whose kept answer is past its time with no flight beside
\* it, or not past its time and touching x (with the flight beside it). Every flight left out
\* heard that x moved.
Moves(x) ==
    LET drops(k) == kept[k] /\ ((exp[k] /\ ~fl[k])
                                \/ (~exp[k] /\ tch[k] = x /\ ~Bug("move_keeps_kept"))
                                \/ (~exp[k] /\ Bug("move_drops_all")))
        gone == {k \in KeySet : drops(k)}
        ended == {k \in KeySet : fl[k] /\ (drops(k) \/ (Bug("move_ends_flights") /\ ~kept[k]))}
    IN
    /\ \E k \in KeySet : fl[k] \/ kept[k]
    /\ Unkept(gone)
    /\ fl' = [k \in KeySet |-> fl[k] /\ k \notin ended]
    /\ mv' = [k \in KeySet |-> IF fl'[k] THEN mv[k] \cup {x} ELSE {}]
    /\ caller' = [c \in Callers |->
           IF caller[c] = "waiting" /\ on[c] \in ended /\ ~Bug("move_strands_callers") THEN "stale"
           ELSE caller[c]]
    /\ last' = [None EXCEPT !.kind = "move", !.x = x]
    /\ UNCHANGED on

\* The whole world moves: every key is dropped.
MovesAll ==
    /\ \E k \in KeySet : fl[k] \/ kept[k]
    /\ Unkept(KeySet)
    /\ fl' = [k \in KeySet |-> FALSE]
    /\ mv' = [k \in KeySet |-> {}]
    /\ caller' = [c \in Callers |-> IF caller[c] = "waiting" THEN "stale" ELSE caller[c]]
    /\ last' = [None EXCEPT !.kind = "all"]
    /\ UNCHANGED on

\* A caller that heard its answer asks again.
AsksAgain(c) ==
    /\ caller[c] \in {"answered", "stale"}
    /\ caller' = [caller EXCEPT ![c] = "idle"]
    /\ on' = [on EXCEPT ![c] = 0]
    /\ last' = None
    /\ UNCHANGED <<fl, kept, tch, exp, mv>>

App ==
    \/ \E c \in Callers, k \in KeySet, fresh \in BOOLEAN : Gets(c, k, fresh)
    \/ \E k \in KeySet : Revalidates(k)
    \/ Passes
    \/ \E x \in WorldKeys : Moves(x)
    \/ MovesAll
    \/ \E c \in Callers : AsksAgain(c)

\* What each key is owed: the work of its flight out ends with an answer.
Owers == KeySet
Busy(k) == fl[k]
OwedBy(k) == \E x \in Touches, keep \in BOOLEAN : Lands(k, x, keep)

NoCallerHangs == \A c \in Callers : caller[c] = "waiting" => P!WaitsOnAFlight(TRUE, fl[on[c]])

CallerHears == \A c \in Callers : ~P!Heard(caller[c] = "waiting") ~> P!Heard(caller[c] = "waiting")

\* An answer whose world key moved while it was out: STALE for its callers, never kept.
MovedIsStale == [][(last'.kind = "land" /\ last'.moved)
    => P!MovedIsStale({caller'[c] : c \in Waiting(last'.k)},
                      LET k == last'.k IN kept'[k] # kept[k] \/ tch'[k] # tch[k] \/ exp'[k] # exp[k])]_vars

\* A move of x drops each kept answer that touches x.
MoveDrops == [][last'.kind = "move"
    => \A k \in KeySet : P!Dropped(kept[k] /\ ~exp[k] /\ tch[k] = last'.x, ~kept'[k])]_vars

\* A move of x leaves a kept answer that touches another key or none, and a flight with nothing
\* kept.
MoveLeaves == [][last'.kind = "move"
    => \A k \in KeySet :
        /\ P!LeftBe(kept[k] /\ ~exp[k] /\ tch[k] # last'.x, kept'[k])
        /\ P!LeftBe(fl[k] /\ ~kept[k], fl'[k])]_vars
====

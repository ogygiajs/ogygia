---- MODULE Moves ----
\* One machine's moves, and the app code each move calls into: its observers, and the cleanups of
\* the visit it leaves (packages/machine/src/run.ts: go, enter, notify; scope.ts: close).
\*
\* The rule this design settles: a move is synchronous and answers at once (go() returns whether
\* it moved, and a cleanup's throw is the move's), so a move made inside app code that a move
\* called runs at once, nested. What hears moves does not nest: a move made while observers are
\* being told waits behind the move being told, and is told after it to every observer.
\* Each call into app code is its own step, and the app may move the machine again there.
EXTENDS Prelude, Planted

CONSTANTS Observers, MaxMoves

VARIABLES state, visit, log, heard, stack, ran

vars == <<state, visit, log, heard, stack, ran>>

P == INSTANCE MachinePromise

States == {"a", "b", "c"}
Steps == [s \in States |-> CASE s = "a" -> {"b", "c"} [] s = "b" -> {"c"} [] s = "c" -> {"a"}]
Visits == 0..MaxMoves

\* A frame is a move in progress on the call stack: the move, the visit it left, the moves it tells
\* (and the next observer), and its phase: "tell" (telling observers), "clean" (running the left
\* visit's cleanup), "done" (back from the cleanup).
Init ==
    /\ state = "a"
    /\ visit = 0
    /\ log = <<>>
    /\ heard = [o \in Observers |-> <<>>]
    /\ stack = <<>>
    /\ ran = [v \in Visits |-> 0]

Top == stack[Len(stack)]
Tellers(st) == {i \in DOMAIN st : st[i].phase = "tell"}

\* The stack once a move to t is entered on top of st, from "app", "observer" or "cleanup" code.
Entered(st, t, from) ==
    LET mv == <<state, t>>
        own == Tellers(st) = {} \/ Bug("nested_notify")
        teller == CHOOSE i \in Tellers(st) : TRUE
        below == IF own \/ Bug("drop_nested") THEN st
                 ELSE [st EXCEPT ![teller].tell = Append(@, mv)]
        phase == IF own THEN "tell"
                 ELSE IF from = "cleanup" /\ Bug("no_clean_nested") THEN "done"
                 ELSE "clean"
        frame == [move |-> mv, left |-> visit, tell |-> IF own THEN <<mv>> ELSE <<>>,
                  next |-> 1, phase |-> phase]
    IN Append(below, frame)

Enter(st, t, from) ==
    /\ Len(log) < MaxMoves
    /\ t \in Steps[state]
    /\ state' = t
    /\ log' = Append(log, <<state, t>>)
    /\ visit' = IF Bug("detach_late") THEN visit ELSE visit + 1
    /\ stack' = Entered(st, t, from)

\* The top frame once it told its next observer.
Told(fr) ==
    LET last == fr.next = Cardinality(Observers)
        rest == IF last THEN Tail(fr.tell) ELSE fr.tell
    IN [fr EXCEPT !.next = IF last THEN 1 ELSE @ + 1,
                  !.tell = rest,
                  !.phase = IF last /\ rest = <<>> THEN "clean" ELSE "tell"]

HeardNow == [heard EXCEPT ![Top.next] = Append(@, Head(Top.tell))]

AppMoves ==
    /\ stack = <<>>
    /\ \E t \in States : Enter(stack, t, "app")
    /\ UNCHANGED <<heard, ran>>

ObserverHears ==
    /\ stack # <<>> /\ Top.phase = "tell"
    /\ heard' = HeardNow
    /\ stack' = [stack EXCEPT ![Len(stack)] = Told(Top)]
    /\ UNCHANGED <<state, visit, log, ran>>

ObserverHearsAndMoves ==
    /\ stack # <<>> /\ Top.phase = "tell"
    /\ heard' = HeardNow
    /\ \E t \in States : Enter([stack EXCEPT ![Len(stack)] = Told(Top)], t, "observer")
    /\ UNCHANGED ran

CleanupRuns ==
    /\ stack # <<>> /\ Top.phase = "clean"
    /\ ran' = [ran EXCEPT ![Top.left] = @ + 1]
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = "done"]
    /\ UNCHANGED <<state, visit, log, heard>>

CleanupRunsAndMoves ==
    /\ stack # <<>> /\ Top.phase = "clean"
    /\ ran' = [ran EXCEPT ![Top.left] = @ + 1]
    /\ \E t \in States : Enter([stack EXCEPT ![Len(stack)].phase = "done"], t, "cleanup")
    /\ UNCHANGED heard

MoveReturns ==
    /\ stack # <<>> /\ Top.phase = "done"
    /\ Len(stack) = 1 \/ ~Bug("return_top_only")
    /\ stack' = IF Len(stack) > 1 /\ Bug("returns_spin") THEN stack
                ELSE SubSeq(stack, 1, Len(stack) - 1)
    /\ visit' = IF Bug("detach_late") THEN visit + 1 ELSE visit
    /\ UNCHANGED <<state, log, heard, ran>>

\* No move is in progress: nothing is left to run until the app moves again.
Rests ==
    /\ stack = <<>>
    /\ UNCHANGED vars

\* What the design owes once the app made a move: the code's own steps, and each call into app code
\* returning.
Owed ==
    \/ ObserverHears
    \/ ObserverHearsAndMoves
    \/ CleanupRuns
    \/ CleanupRunsAndMoves
    \/ MoveReturns

Next ==
    \/ AppMoves
    \/ Owed
    \/ Rests

\* A move in progress goes on: app code it calls returns (an observer or a cleanup that never
\* returns hangs any code, not only a machine).
Spec == Init /\ [][Next]_vars /\ WF_vars(Owed)

HeardInOrder == \A o \in Observers : P!HeardInOrder(heard[o], log)
HeardAll == stack = <<>> => \A o \in Observers : P!HeardAll(heard[o], log)
CleanupOnce == \A v \in Visits : P!AtMostOnce(ran[v])
CleanupRan == stack = <<>> => \A v \in 0..(visit - 1) : P!Once(ran[v])
MovesReturn == (stack # <<>>) ~> P!Returned(stack)
====

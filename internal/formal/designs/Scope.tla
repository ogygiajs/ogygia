---- MODULE Scope ----
\* Four scopes (top; its children mid and side, side the newer; and mid's child leaf), the cleanups
\* given to them, and their closes (packages/machine/src/scope.ts: Life.defer, Life.close). A close
\* marks the scope closed at once, closes its children newest first, takes the cleanups it holds,
\* and runs them newest first. Closing a closed scope does nothing. A cleanup given to a
\* closed scope runs at once. Each cleanup is a call into app code, which may close a scope, give
\* a scope another cleanup, or throw there. A close aborts its scope's signal once its children are
\* closed, before it takes its cleanups (what listens to the signal does nothing else here), and
\* throws what its cleanups threw, and what the closes they and it made threw, once all ran.
\*
\* The rules this design settles: a parent closed from inside its child's close (a child's cleanup
\* closes the parent) runs its own cleanups once the child's close is done, never between them,
\* however many scopes lie between the close that was made and the one it closes. A
\* cleanup given to that parent after it was marked closed is not one of its own: it runs at once,
\* as a cleanup given to any closed scope does, even while the child still has cleanups to run. A
\* parent that waits on a child's close keeps what it caught from the children it closed before.
EXTENDS Prelude, Planted

CONSTANTS Cleanups

Scopes == {"top", "mid", "side", "leaf"}
None == "none"
\* Each scope's children, oldest first.
Kids(s) == CASE s = "top" -> <<"mid", "side">> [] s = "mid" -> <<"leaf">> [] OTHER -> <<>>

VARIABLES closed, held, owner, ran, order, snap, stack, owed, saved, aborted, threw, thrown, shut

vars == <<closed, held, owner, ran, order, snap, stack, owed, saved, aborted, threw, thrown, shut>>

P == INSTANCE ScopePromise

Used == {d \in Cleanups : owner[d] # "none"}
Fresh == CHOOSE d \in Cleanups \ Used : \A e \in Cleanups \ Used : d <= e

Init ==
    /\ closed = [s \in Scopes |-> FALSE]
    /\ held = [s \in Scopes |-> <<>>]
    /\ owner = [d \in Cleanups |-> "none"]
    /\ ran = [d \in Cleanups |-> 0]
    /\ order = <<>>
    /\ snap = [s \in Scopes |-> <<>>]
    /\ stack = <<>>
    /\ owed = [s \in Scopes |-> None]
    /\ saved = [s \in Scopes |-> {}]
    /\ aborted = [s \in Scopes |-> FALSE]
    /\ threw = {}
    /\ thrown = {}
    /\ shut = None

Top == stack[Len(stack)]
Pop(st) == SubSeq(st, 1, Len(st) - 1)
OnStack(s) == \E i \in DOMAIN stack : stack[i].scope = s
\* Still closing: running its close, or waiting for its child's to be done.
Closing(s) == s # None /\ (OnStack(s) \/ \E c \in Scopes : owed[c] = s)
\* Its close is done (it has left its parent's children).
Finished(s) == closed[s] /\ ~Closing(s)
\* The child a close of s turns to next: its newest child whose close is not done.
Linked(s) == {k \in Range(Kids(s)) : ~Finished(k)}
NextChild(s) ==
    IF Linked(s) = {} THEN None
    ELSE CHOOSE k \in Linked(s) : \A j \in Linked(s) :
        IF Bug("siblings_oldest_first") THEN Pos(Kids(s), k) <= Pos(Kids(s), j)
        ELSE Pos(Kids(s), k) >= Pos(Kids(s), j)
\* A close in progress: its scope, how far it is, the cleanups it took and has still to run, and
\* what it caught so far (the cleanups whose throw it will throw).
Frame(s, phase) == [scope |-> s, phase |-> phase, list |-> <<>>, errs |-> {}]

\* Closing s: a closed scope stays as it is; an open one is marked closed and gets a frame. `shut`
\* names the scope a step closes, so a close of a closed scope is seen too.
CloseOf(st, s) ==
    /\ shut' = s
    /\ closed' = IF closed[s] \/ Bug("close_reruns") THEN closed ELSE [closed EXCEPT ![s] = TRUE]
    /\ stack' = IF closed[s] THEN st ELSE Append(st, Frame(s, "children"))
    /\ aborted' = IF Bug("abort_first") /\ ~closed[s] THEN [aborted EXCEPT ![s] = TRUE] ELSE aborted

\* Scope s is given cleanup d: held, or run at once when s is closed (after `before`, the cleanup
\* that gave it, if any).
GiveOf(s, d, before) ==
    /\ owner' = [owner EXCEPT ![d] = s]
    /\ IF closed[s] /\ ~Bug("keep_after_close") /\ ~(Bug("closed_waits_for_child") /\ \E k \in Range(Kids(s)) : Closing(k))
       THEN /\ ran' = [e \in Cleanups |-> ran[e] + (IF e \in {d} \cup Range(before) THEN 1 ELSE 0)]
            /\ order' = order \o before \o <<d>>
            /\ UNCHANGED held
       ELSE /\ held' = [held EXCEPT ![s] = Append(@, d)]
            /\ ran' = [e \in Cleanups |-> ran[e] + (IF e \in Range(before) THEN 1 ELSE 0)]
            /\ order' = order \o before

AppGives(s) ==
    /\ stack = <<>>
    /\ Used # Cleanups
    /\ GiveOf(s, Fresh, <<>>)
    /\ shut' = None
    /\ UNCHANGED <<closed, snap, stack, owed, saved, aborted, threw, thrown>>

\* The app's close: it throws nothing yet (`thrown`), and nothing has thrown inside it (`threw`).
AppCloses(s) ==
    /\ stack = <<>>
    /\ CloseOf(stack, s)
    /\ threw' = {}
    /\ thrown' = {}
    /\ UNCHANGED <<held, owner, ran, order, snap, owed, saved>>

Turn == NextChild(Top.scope)
HasOpenChild == Turn # None /\ ~closed[Turn] /\ ~Bug("parent_first")
InsideChild == Closing(Turn) /\ ~Bug("parent_runs_inside_child")

\* A scope closed inside its child's close: its cleanups are owed until the child's close is done.
\* Its close returns, throwing nothing: what it caught so far it keeps for when it goes on.
Waits ==
    /\ stack' = Pop(stack)
    /\ owed' = [owed EXCEPT ![Turn] = Top.scope]
    /\ saved' = [saved EXCEPT ![Top.scope] = Top.errs]
    /\ shut' = None
    /\ UNCHANGED <<closed, held, owner, ran, order, snap, aborted, threw, thrown>>

Goes(phase) ==
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = phase]
    /\ shut' = None
    /\ UNCHANGED <<closed, held, owner, ran, order, snap, owed, saved, aborted, threw, thrown>>

\* The top frame closes its children first, newest first; inside a child's close it waits for it;
\* with neither, it goes on to its cleanups.
ClosesChildren ==
    /\ stack # <<>> /\ Top.phase = "children"
    /\ CASE HasOpenChild ->
              /\ CloseOf([stack EXCEPT ![Len(stack)].phase = "child_returned"], Turn)
              /\ UNCHANGED <<held, owner, ran, order, snap, owed, saved, threw, thrown>>
         [] InsideChild -> Waits
         [] OTHER -> Goes("take")

\* The child's close returned. It may have returned early: it waits on a close of its own child
\* further up the stack. Then this scope waits on it in turn. Else it goes on to its next child.
ChildReturns ==
    /\ stack # <<>> /\ Top.phase = "child_returned"
    /\ CASE Closing(Turn) /\ Bug("resume_skips_middle") -> Goes("take")
         [] Closing(Turn) -> Waits
         [] OTHER -> Goes("children")

\* The top frame aborts its scope's signal and takes the cleanups its scope holds.
CleanupsTaken ==
    /\ stack # <<>> /\ Top.phase = "take"
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = "cleanups", ![Len(stack)].list = held[Top.scope]]
    /\ held' = IF Bug("close_reruns") THEN held ELSE [held EXCEPT ![Top.scope] = <<>>]
    /\ snap' = [snap EXCEPT ![Top.scope] = held[Top.scope]]
    /\ aborted' = IF Bug("abort_first") \/ Bug("abort_last") THEN aborted
                   ELSE [aborted EXCEPT ![Top.scope] = TRUE]
    /\ shut' = None
    /\ UNCHANGED <<closed, owner, ran, order, owed, saved, threw, thrown>>

\* The next cleanup of the top frame: the newest it took.
NextOne == IF Bug("oldest_first") THEN Head(Top.list) ELSE Top.list[Len(Top.list)]
Rest == IF Bug("oldest_first") THEN Tail(Top.list) ELSE SubSeq(Top.list, 1, Len(Top.list) - 1)
Ran(d) == ran' = [ran EXCEPT ![d] = @ + 1] /\ order' = Append(order, d)
Running == stack # <<>> /\ Top.phase = "cleanups" /\ Top.list # <<>>
Rested == [stack EXCEPT ![Len(stack)].list = Rest]

CleanupRuns ==
    /\ Running
    /\ Ran(NextOne)
    /\ stack' = Rested
    /\ shut' = None
    /\ UNCHANGED <<closed, held, owner, snap, owed, saved, aborted, threw, thrown>>

\* The next cleanup throws: the close catches it and goes on.
CleanupThrows ==
    /\ Running
    /\ Ran(NextOne)
    /\ stack' = [Rested EXCEPT ![Len(stack)].errs = @ \cup {NextOne}]
    /\ threw' = threw \cup {NextOne}
    /\ shut' = None
    /\ UNCHANGED <<closed, held, owner, snap, owed, saved, aborted, thrown>>

\* The next cleanup closes a scope; what that close throws, the cleanup throws on.
CleanupCloses(s) ==
    /\ Running
    /\ Ran(NextOne)
    /\ CloseOf(Rested, s)
    /\ UNCHANGED <<held, owner, snap, owed, saved, threw, thrown>>

CleanupGives(s) ==
    /\ Running
    /\ Used # Cleanups
    /\ GiveOf(s, Fresh, <<NextOne>>)
    /\ stack' = Rested
    /\ shut' = None
    /\ UNCHANGED <<closed, snap, owed, saved, aborted, threw, thrown>>

\* What a close that returns hands the frame under it (the close of its parent, or the cleanup that
\* made it, which throws it on): what it caught.
HandOn(st, errs) ==
    IF Bug("child_throw_lost") /\ st[Len(st)].phase = "child_returned" THEN st
    ELSE [st EXCEPT ![Len(st)].errs = @ \cup errs]

\* A frame whose cleanups all ran returns: a child's close hands on to the parent close it owes,
\* which takes up again from its children with what both caught (it, before it waited), and a
\* parent_first close closes
\* its child only now. The close at the bottom, the app's, throws what it caught.
CloseReturns ==
    /\ stack # <<>> /\ Top.phase = "cleanups" /\ Top.list = <<>>
    /\ Len(stack) = 1 \/ ~Bug("return_bottom_only")
    /\ CASE owed[Top.scope] # None ->
              /\ stack' = Append(Pop(stack),
                     [Frame(owed[Top.scope], "children") EXCEPT !.errs =
                         saved[owed[Top.scope]] \cup (IF Bug("owed_throw_lost") THEN {} ELSE Top.errs)])
              /\ owed' = [owed EXCEPT ![Top.scope] = None]
              /\ saved' = [saved EXCEPT ![owed[Top.scope]] = {}]
              /\ UNCHANGED <<closed, aborted, thrown>>
         [] Bug("parent_first") /\ Turn # None /\ ~closed[Turn] ->
              /\ closed' = [closed EXCEPT ![Turn] = TRUE]
              /\ stack' = Append(Pop(stack), [Frame(Turn, "children") EXCEPT !.errs = Top.errs])
              /\ UNCHANGED <<owed, saved, aborted, thrown>>
         [] OTHER ->
              /\ closed' = IF Bug("close_reruns") THEN [closed EXCEPT ![Top.scope] = TRUE] ELSE closed
              /\ stack' = IF Bug("close_spins") /\ Len(stack) > 1
                          THEN [stack EXCEPT ![Len(stack)].phase = "take"]
                          ELSE IF Len(stack) = 1 THEN <<>> ELSE HandOn(Pop(stack), Top.errs)
              /\ thrown' = IF Len(stack) = 1 THEN Top.errs ELSE thrown
              /\ aborted' = IF Bug("abort_last") THEN [aborted EXCEPT ![Top.scope] = TRUE] ELSE aborted
              /\ UNCHANGED <<owed, saved>>
    /\ shut' = None
    /\ UNCHANGED <<held, owner, ran, order, snap, threw>>

App ==
    \/ \E s \in Scopes : AppGives(s)
    \/ \E s \in Scopes : AppCloses(s)

\* What a close in progress is owed: its own steps, and each cleanup it calls returning (a cleanup
\* that never returns hangs any code, not only a scope).
Owers == {"close"}
Busy(o) == stack # <<>>
OwedBy(o) ==
    \/ ClosesChildren
    \/ ChildReturns
    \/ CleanupsTaken
    \/ CleanupRuns
    \/ CleanupThrows
    \/ \E s \in Scopes : CleanupCloses(s)
    \/ \E s \in Scopes : CleanupGives(s)
    \/ CloseReturns

RunsOnce == \A d \in Cleanups : P!RunsOnce(ran[d])

NothingLeft == stack = <<>> => \A d \in Used : P!NothingLeft(closed[owner[d]], ran[d])

\* A scope's cleanups not run yet: held, or taken by its close and still to run.
Holds(c) ==
    Len(held[c])
        + (IF OnStack(c)
           THEN Len(stack[CHOOSE i \in DOMAIN stack : stack[i].scope = c].list)
           ELSE 0)

ChildFirst == [][\A d \in Cleanups, k \in Scopes :
    (owner[d] \in Scopes /\ k \in Range(Kids(owner[d])) /\ ran'[d] > ran[d]
        /\ d \in Range(snap[owner[d]]))
        => P!ChildClosedFirst(closed[k], Holds(k))]_vars

NewestFirst == \A s \in Scopes : P!NewestFirst(snap[s], order)

AtOnceWhenClosed == [][\A d \in Cleanups :
    (owner[d] = "none" /\ owner'[d] # "none" /\ closed[owner'[d]]) => P!RunsAtOnce(ran'[d])]_vars

\* The signal of a closing scope aborts once each child is closed and holds nothing.
ChildrenBeforeSignal == [][\A s, k \in Scopes :
    (~aborted[s] /\ aborted'[s] /\ k \in Range(Kids(s)))
        => P!ChildClosedFirst(closed[k], Holds(k))]_vars

\* A close closes its children newest first: as it closes one, each newer one is closed.
SiblingsNewestFirst == [][\A s, c, y \in Scopes :
    (stack # <<>> /\ Top.scope = s /\ Top.phase = "children" /\ ~closed[c] /\ closed'[c]
        /\ c \in Range(Kids(s)) /\ y \in Range(Kids(s)) /\ Pos(Kids(s), c) < Pos(Kids(s), y))
        => P!NewerClosedFirst(closed[y])]_vars

\* A cleanup a close took runs once its scope's signal aborted.
SignalBeforeRest == [][\A d \in Cleanups :
    (owner[d] \in Scopes /\ ran'[d] > ran[d] /\ d \in Range(snap[owner[d]]))
        => P!SignalBeforeRest(aborted[owner[d]])]_vars

\* The app's close, as it returns, throws what every cleanup that threw inside it threw.
ThrowsWhatThrew == [][(stack # <<>> /\ stack' = <<>>) => P!ThrowsWhatThrew(thrown', threw')]_vars

ClosesReturn == ~P!AllRan(stack) ~> P!AllRan(stack)
====

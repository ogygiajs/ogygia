---- MODULE Scope ----
\* A chain of three scopes (top, its child mid, and mid's child leaf), the cleanups given to them,
\* and their closes (packages/machine/src/scope.ts: Life.defer, Life.close). A close marks the scope closed at once,
\* closes its child, takes the cleanups it holds, and runs them newest first. A cleanup given to a
\* closed scope runs at once. Each cleanup is a call into app code, which may close a scope or give
\* a scope another cleanup there.
\*
\* The rules this design settles: a parent closed from inside its child's close (a child's cleanup
\* closes the parent) runs its own cleanups once the child's close is done, never between them,
\* however many scopes lie between the close that was made and the one it closes. A
\* cleanup given to that parent after it was marked closed is not one of its own: it runs at once,
\* as a cleanup given to any closed scope does, even while the child still has cleanups to run.
EXTENDS Prelude, Planted

CONSTANTS Cleanups

Scopes == {"top", "mid", "leaf"}
None == "none"
Child(s) == CASE s = "top" -> "mid" [] s = "mid" -> "leaf" [] OTHER -> None

VARIABLES closed, held, owner, ran, order, snap, stack, owed

vars == <<closed, held, owner, ran, order, snap, stack, owed>>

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

Top == stack[Len(stack)]
Pop(st) == SubSeq(st, 1, Len(st) - 1)
OnStack(s) == \E i \in DOMAIN stack : stack[i].scope = s
\* Still closing: running its close, or waiting for its child's to be done.
Closing(s) == OnStack(s) \/ \E c \in Scopes : owed[c] = s
Frame(s, phase) == [scope |-> s, phase |-> phase, list |-> <<>>]

\* Closing s: a closed scope stays as it is; an open one is marked closed and gets a frame.
CloseOf(st, s) ==
    /\ closed' = IF closed[s] \/ Bug("close_reruns") THEN closed ELSE [closed EXCEPT ![s] = TRUE]
    /\ stack' = IF closed[s] THEN st ELSE Append(st, Frame(s, "children"))

\* Scope s is given cleanup d: held, or run at once when s is closed (after `before`, the cleanup
\* that gave it, if any).
GiveOf(s, d, before) ==
    /\ owner' = [owner EXCEPT ![d] = s]
    /\ IF closed[s] /\ ~Bug("keep_after_close") /\ ~(Bug("closed_waits_for_child") /\ Child(s) # None /\ Closing(Child(s)))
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
    /\ UNCHANGED <<closed, snap, stack, owed>>

AppCloses(s) ==
    /\ stack = <<>>
    /\ CloseOf(stack, s)
    /\ UNCHANGED <<held, owner, ran, order, snap, owed>>

HasOpenChild == Child(Top.scope) # None /\ ~closed[Child(Top.scope)] /\ ~Bug("parent_first")
InsideChild ==
    Child(Top.scope) # None /\ Closing(Child(Top.scope)) /\ ~Bug("parent_runs_inside_child")

\* The top frame closes its child first.
ChildCloses ==
    /\ stack # <<>> /\ Top.phase = "children" /\ HasOpenChild
    /\ CloseOf([stack EXCEPT ![Len(stack)].phase = "child_returned"], Child(Top.scope))
    /\ UNCHANGED <<held, owner, ran, order, snap, owed>>

\* A scope closed inside its child's close: its cleanups are owed until the child's close is done.
Waits ==
    /\ stack' = Pop(stack)
    /\ owed' = [owed EXCEPT ![Child(Top.scope)] = Top.scope]
    /\ UNCHANGED <<closed, held, owner, ran, order, snap>>

ParentWaitsForChild ==
    /\ stack # <<>> /\ Top.phase = "children" /\ ~HasOpenChild /\ InsideChild
    /\ Waits

NoChildToClose ==
    /\ stack # <<>> /\ Top.phase = "children" /\ ~HasOpenChild /\ ~InsideChild
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = "take"]
    /\ UNCHANGED <<closed, held, owner, ran, order, snap, owed>>

\* The child's close returned. It may have returned early: it waits on a close of its own child
\* further up the stack. Then this scope waits on it in turn.
ChildStillClosing == Closing(Child(Top.scope)) /\ ~Bug("resume_skips_middle")

ChildReturnedWaits ==
    /\ stack # <<>> /\ Top.phase = "child_returned" /\ ChildStillClosing
    /\ Waits

ChildReturnedDone ==
    /\ stack # <<>> /\ Top.phase = "child_returned" /\ ~ChildStillClosing
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = "take"]
    /\ UNCHANGED <<closed, held, owner, ran, order, snap, owed>>

\* The top frame takes the cleanups its scope holds.
CleanupsTaken ==
    /\ stack # <<>> /\ Top.phase = "take"
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = "cleanups", ![Len(stack)].list = held[Top.scope]]
    /\ held' = IF Bug("close_reruns") THEN held ELSE [held EXCEPT ![Top.scope] = <<>>]
    /\ snap' = [snap EXCEPT ![Top.scope] = held[Top.scope]]
    /\ UNCHANGED <<closed, owner, ran, order, owed>>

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
    /\ UNCHANGED <<closed, held, owner, snap, owed>>

CleanupCloses(s) ==
    /\ Running
    /\ Ran(NextOne)
    /\ CloseOf(Rested, s)
    /\ UNCHANGED <<held, owner, snap, owed>>

CleanupGives(s) ==
    /\ Running
    /\ Used # Cleanups
    /\ GiveOf(s, Fresh, <<NextOne>>)
    /\ stack' = Rested
    /\ UNCHANGED <<closed, snap, owed>>

\* A frame whose cleanups all ran returns: a child's close hands on to the parent close it owes,
\* which takes up again from its children, and a parent_first close closes its child only now.
CloseReturns ==
    /\ stack # <<>> /\ Top.phase = "cleanups" /\ Top.list = <<>>
    /\ Len(stack) = 1 \/ ~Bug("return_bottom_only")
    /\ CASE owed[Top.scope] # None ->
              /\ stack' = Append(Pop(stack), Frame(owed[Top.scope], "children"))
              /\ owed' = [owed EXCEPT ![Top.scope] = None]
              /\ UNCHANGED closed
         [] Bug("parent_first") /\ Child(Top.scope) # None /\ ~closed[Child(Top.scope)] ->
              /\ closed' = [closed EXCEPT ![Child(Top.scope)] = TRUE]
              /\ stack' = Append(Pop(stack), Frame(Child(Top.scope), "children"))
              /\ UNCHANGED owed
         [] OTHER ->
              /\ closed' = IF Bug("close_reruns") THEN [closed EXCEPT ![Top.scope] = TRUE] ELSE closed
              /\ stack' = IF Bug("close_spins") /\ Len(stack) > 1
                          THEN [stack EXCEPT ![Len(stack)].phase = "take"]
                          ELSE Pop(stack)
              /\ UNCHANGED owed
    /\ UNCHANGED <<held, owner, ran, order, snap>>

App ==
    \/ \E s \in Scopes : AppGives(s)
    \/ \E s \in Scopes : AppCloses(s)

\* What a close in progress is owed: its own steps, and each cleanup it calls returning (a cleanup
\* that never returns hangs any code, not only a scope).
Owers == {"close"}
Busy(o) == stack # <<>>
OwedBy(o) ==
    \/ ChildCloses
    \/ ParentWaitsForChild
    \/ NoChildToClose
    \/ ChildReturnedWaits
    \/ ChildReturnedDone
    \/ CleanupsTaken
    \/ CleanupRuns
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

ChildFirst == [][\A d \in Cleanups :
    (owner[d] \in Scopes /\ Child(owner[d]) # None /\ ran'[d] > ran[d]
        /\ d \in Range(snap[owner[d]]))
        => P!ChildClosedFirst(closed[Child(owner[d])], Holds(Child(owner[d])))]_vars

NewestFirst == \A s \in Scopes : P!NewestFirst(snap[s], order)

AtOnceWhenClosed == [][\A d \in Cleanups :
    (owner[d] = "none" /\ owner'[d] # "none" /\ closed[owner'[d]]) => P!RunsAtOnce(ran'[d])]_vars

ClosesReturn == ~P!AllRan(stack) ~> P!AllRan(stack)
====

---- MODULE Scope ----
\* A chain of three scopes (top, its child mid, and mid's child leaf), the cleanups given to them,
\* and their closes (packages/machine/src/scope.ts: Life.defer, Life.close). A close marks the scope closed at once,
\* closes its child, takes the cleanups it holds, and runs them newest first. A cleanup given to a
\* closed scope runs at once. Each cleanup is a call into app code, which may close a scope, give
\* a scope another cleanup, or throw there. A close aborts its scope's signal once its children are
\* closed, before it takes its cleanups (what listens to the signal does nothing else here), and
\* throws what its cleanups threw, and what the closes they and it made threw, once all ran.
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

VARIABLES closed, held, owner, ran, order, snap, stack, owed, aborted, threw, thrown

vars == <<closed, held, owner, ran, order, snap, stack, owed, aborted, threw, thrown>>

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
    /\ aborted = [s \in Scopes |-> FALSE]
    /\ threw = {}
    /\ thrown = {}

Top == stack[Len(stack)]
Pop(st) == SubSeq(st, 1, Len(st) - 1)
OnStack(s) == \E i \in DOMAIN stack : stack[i].scope = s
\* Still closing: running its close, or waiting for its child's to be done.
Closing(s) == OnStack(s) \/ \E c \in Scopes : owed[c] = s
\* A close in progress: its scope, how far it is, the cleanups it took and has still to run, and
\* what it caught so far (the cleanups whose throw it will throw).
Frame(s, phase) == [scope |-> s, phase |-> phase, list |-> <<>>, errs |-> {}]

\* Closing s: a closed scope stays as it is; an open one is marked closed and gets a frame.
CloseOf(st, s) ==
    /\ closed' = IF closed[s] \/ Bug("close_reruns") THEN closed ELSE [closed EXCEPT ![s] = TRUE]
    /\ stack' = IF closed[s] THEN st ELSE Append(st, Frame(s, "children"))
    /\ aborted' = IF Bug("abort_first") /\ ~closed[s] THEN [aborted EXCEPT ![s] = TRUE] ELSE aborted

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
    /\ UNCHANGED <<closed, snap, stack, owed, aborted, threw, thrown>>

\* The app's close: it throws nothing yet (`thrown`), and nothing has thrown inside it (`threw`).
AppCloses(s) ==
    /\ stack = <<>>
    /\ CloseOf(stack, s)
    /\ threw' = {}
    /\ thrown' = {}
    /\ UNCHANGED <<held, owner, ran, order, snap, owed>>

HasOpenChild == Child(Top.scope) # None /\ ~closed[Child(Top.scope)] /\ ~Bug("parent_first")
InsideChild ==
    Child(Top.scope) # None /\ Closing(Child(Top.scope)) /\ ~Bug("parent_runs_inside_child")

\* A scope closed inside its child's close: its cleanups are owed until the child's close is done.
\* Its close returns, throwing nothing (a scope has one child, so it has caught nothing yet).
Waits ==
    /\ stack' = Pop(stack)
    /\ owed' = [owed EXCEPT ![Child(Top.scope)] = Top.scope]
    /\ UNCHANGED <<closed, held, owner, ran, order, snap, aborted, threw, thrown>>

TakesNext ==
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = "take"]
    /\ UNCHANGED <<closed, held, owner, ran, order, snap, owed, aborted, threw, thrown>>

\* The top frame closes its child first; inside its child's close it waits for it; with neither,
\* it goes on to its cleanups.
ClosesChildren ==
    /\ stack # <<>> /\ Top.phase = "children"
    /\ CASE HasOpenChild ->
              /\ CloseOf([stack EXCEPT ![Len(stack)].phase = "child_returned"], Child(Top.scope))
              /\ UNCHANGED <<held, owner, ran, order, snap, owed, threw, thrown>>
         [] InsideChild -> Waits
         [] OTHER -> TakesNext

\* The child's close returned. It may have returned early: it waits on a close of its own child
\* further up the stack. Then this scope waits on it in turn.
ChildStillClosing == Closing(Child(Top.scope)) /\ ~Bug("resume_skips_middle")

ChildReturns ==
    /\ stack # <<>> /\ Top.phase = "child_returned"
    /\ IF ChildStillClosing THEN Waits ELSE TakesNext

\* The top frame aborts its scope's signal and takes the cleanups its scope holds.
CleanupsTaken ==
    /\ stack # <<>> /\ Top.phase = "take"
    /\ stack' = [stack EXCEPT ![Len(stack)].phase = "cleanups", ![Len(stack)].list = held[Top.scope]]
    /\ held' = IF Bug("close_reruns") THEN held ELSE [held EXCEPT ![Top.scope] = <<>>]
    /\ snap' = [snap EXCEPT ![Top.scope] = held[Top.scope]]
    /\ aborted' = IF Bug("abort_first") \/ Bug("abort_last") THEN aborted
                   ELSE [aborted EXCEPT ![Top.scope] = TRUE]
    /\ UNCHANGED <<closed, owner, ran, order, owed, threw, thrown>>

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
    /\ UNCHANGED <<closed, held, owner, snap, owed, aborted, threw, thrown>>

\* The next cleanup throws: the close catches it and goes on.
CleanupThrows ==
    /\ Running
    /\ Ran(NextOne)
    /\ stack' = [Rested EXCEPT ![Len(stack)].errs = @ \cup {NextOne}]
    /\ threw' = threw \cup {NextOne}
    /\ UNCHANGED <<closed, held, owner, snap, owed, aborted, thrown>>

\* The next cleanup closes a scope; what that close throws, the cleanup throws on.
CleanupCloses(s) ==
    /\ Running
    /\ Ran(NextOne)
    /\ CloseOf(Rested, s)
    /\ UNCHANGED <<held, owner, snap, owed, threw, thrown>>

CleanupGives(s) ==
    /\ Running
    /\ Used # Cleanups
    /\ GiveOf(s, Fresh, <<NextOne>>)
    /\ stack' = Rested
    /\ UNCHANGED <<closed, snap, owed, aborted, threw, thrown>>

\* What a close that returns hands the frame under it (the close of its parent, or the cleanup that
\* made it, which throws it on): what it caught.
HandOn(st, errs) ==
    IF Bug("child_throw_lost") /\ st[Len(st)].phase = "child_returned" THEN st
    ELSE [st EXCEPT ![Len(st)].errs = @ \cup errs]

\* A frame whose cleanups all ran returns: a child's close hands on to the parent close it owes,
\* which takes up again from its children with what both caught, and a parent_first close closes
\* its child only now. The close at the bottom, the app's, throws what it caught.
CloseReturns ==
    /\ stack # <<>> /\ Top.phase = "cleanups" /\ Top.list = <<>>
    /\ Len(stack) = 1 \/ ~Bug("return_bottom_only")
    /\ CASE owed[Top.scope] # None ->
              /\ stack' = Append(Pop(stack),
                     [Frame(owed[Top.scope], "children") EXCEPT !.errs =
                         IF Bug("owed_throw_lost") THEN {} ELSE Top.errs])
              /\ owed' = [owed EXCEPT ![Top.scope] = None]
              /\ UNCHANGED <<closed, aborted, thrown>>
         [] Bug("parent_first") /\ Child(Top.scope) # None /\ ~closed[Child(Top.scope)] ->
              /\ closed' = [closed EXCEPT ![Child(Top.scope)] = TRUE]
              /\ stack' = Append(Pop(stack), [Frame(Child(Top.scope), "children") EXCEPT !.errs = Top.errs])
              /\ UNCHANGED <<owed, aborted, thrown>>
         [] OTHER ->
              /\ closed' = IF Bug("close_reruns") THEN [closed EXCEPT ![Top.scope] = TRUE] ELSE closed
              /\ stack' = IF Bug("close_spins") /\ Len(stack) > 1
                          THEN [stack EXCEPT ![Len(stack)].phase = "take"]
                          ELSE IF Len(stack) = 1 THEN <<>> ELSE HandOn(Pop(stack), Top.errs)
              /\ thrown' = IF Len(stack) = 1 THEN Top.errs ELSE thrown
              /\ aborted' = IF Bug("abort_last") THEN [aborted EXCEPT ![Top.scope] = TRUE] ELSE aborted
              /\ UNCHANGED owed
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

ChildFirst == [][\A d \in Cleanups :
    (owner[d] \in Scopes /\ Child(owner[d]) # None /\ ran'[d] > ran[d]
        /\ d \in Range(snap[owner[d]]))
        => P!ChildClosedFirst(closed[Child(owner[d])], Holds(Child(owner[d])))]_vars

NewestFirst == \A s \in Scopes : P!NewestFirst(snap[s], order)

AtOnceWhenClosed == [][\A d \in Cleanups :
    (owner[d] = "none" /\ owner'[d] # "none" /\ closed[owner'[d]]) => P!RunsAtOnce(ran'[d])]_vars

\* The signal of a closing scope aborts once its child is closed and holds nothing.
ChildrenBeforeSignal == [][\A s \in Scopes :
    (~aborted[s] /\ aborted'[s] /\ Child(s) # None)
        => P!ChildClosedFirst(closed[Child(s)], Holds(Child(s)))]_vars

\* A cleanup a close took runs once its scope's signal aborted.
SignalBeforeRest == [][\A d \in Cleanups :
    (owner[d] \in Scopes /\ ran'[d] > ran[d] /\ d \in Range(snap[owner[d]]))
        => P!SignalBeforeRest(aborted[owner[d]])]_vars

\* The app's close, as it returns, throws what every cleanup that threw inside it threw.
ThrowsWhatThrew == [][(stack # <<>> /\ stack' = <<>>) => P!ThrowsWhatThrew(thrown', threw')]_vars

ClosesReturn == ~P!AllRan(stack) ~> P!AllRan(stack)
====

---- MODULE PageLookup ----
\* A process's page lookups and the places their page loads hold (packages/core/src/server/
\* render-page.ts: Lookups.look_up, its waiter's enter and gone, settle, the write-off;
\* page-facts.ts: lookup_opened, answering_lookup, lookup_fetched).
\*
\* A render outside its page asks for its page's facts (the app's step). When every place is held
\* by a load its lookup gave up on, it misses at once and starts no load. Else it takes a free
\* place, its page load starting, or waits in line for one. Its request may end (the app's step):
\* waiting, it leaves the line; loading, it misses, its data request is aborted and its load gives
\* up, holding its place. Its deadline comes (the timer's step): the same. A give-up that leaves
\* every place held by a given-up load lets the whole line go in that step: each lookup in it
\* misses at once, as one asking then would (#3197). A load ends (the
\* upstream's step: Kit's data request and ogygia's handle answering it are both over): a lookup
\* still loading is answered (or misses, a failed answer), and the load's place goes to the next
\* lookup in line, in the same step. A load its lookup gave up on is written off once its time is up
\* (the timer's step: past every lookup's deadline, so its lookup gave up first): its place goes to
\* the next in line, and the load runs on, uncounted, until it ends.
\*
\* Time is not counted: the 5 s deadline and the 60 s write-off are one step each. The answer's
\* data (a hit or a miss of the page's loads) is not modelled: an answered lookup and a failed one
\* differ only by what the render shows, never by the places. A load whose data request ogygia's
\* handle never answers (the place goes back once Kit's fetch settles, `lookup_fetched`) is one
\* that ends.
EXTENDS Prelude, Planted

CONSTANTS N, Max

Lookups == 1..N

\* What a lookup is: `idle` (not asked), `waiting` (in line), `loading` (its load holds a place),
\* `answered`, `missed` (at once, or its load failed), `gave_up` (its request ended or its deadline
\* came first). What its page load is: `none`, `running` (it holds a place),
\* `given_up` (its lookup missed; it still runs and holds its place), `written_off` (it runs,
\* uncounted, its place freed), `ended`.
VARIABLES look, load, aborted, line, held

vars == <<look, load, aborted, line, held>>

P == INSTANCE PageLookupPromise

Counted == {c \in Lookups : load[c] \in {"running", "given_up"}}
GivenUp == {c \in Lookups : load[c] = "given_up"}

\* Every place held is held by a load its lookup gave up on.
Stuck == held >= Max /\ Cardinality(GivenUp) >= held

Init ==
    /\ look = [c \in Lookups |-> "idle"]
    /\ load = [c \in Lookups |-> "none"]
    /\ aborted = [c \in Lookups |-> FALSE]
    /\ line = <<>>
    /\ held = 0

\* A place is free: the next lookup in line takes it and its load starts, in this step.
HandOn(lk, ld) ==
    IF line = <<>> \/ Bug("no_handoff")
    THEN [look |-> lk, load |-> ld, line |-> line, held |-> held - 1]
    ELSE LET next == Head(line) IN
         [look |-> [lk EXCEPT ![next] = "loading"],
          load |-> [ld EXCEPT ![next] = "running"],
          line |-> Tail(line),
          held |-> held]

\* Every place is stuck once `ld` holds them all with given-up loads: each lookup in line misses.
LetGo(lk) == [x \in Lookups |-> IF \E i \in 1..Len(line) : line[i] = x THEN "missed" ELSE lk[x]]

\* A lookup gives up: waiting, it leaves the line; loading, its data request is aborted and its load
\* runs on, given up, holding its place, and if that leaves every place stuck the line is let go.
GivesUp(c) ==
    /\ look[c] \in {"waiting", "loading"}
    /\ IF look[c] = "waiting"
       THEN /\ look' = [look EXCEPT ![c] = "gave_up"]
            /\ line' = SelectSeq(line, LAMBDA x : x # c)
            /\ UNCHANGED <<load, aborted, held>>
       ELSE IF Bug("deadline_frees_place")
       THEN LET h == HandOn([look EXCEPT ![c] = "gave_up"], [load EXCEPT ![c] = "given_up"]) IN
            /\ look' = [look EXCEPT ![c] = "gave_up"]
            /\ look' = h.look
            /\ load' = h.load
            /\ line' = h.line
            /\ held' = h.held
            /\ aborted' = [aborted EXCEPT ![c] = TRUE]
       ELSE LET ld == [load EXCEPT ![c] = "given_up"]
                lk == [look EXCEPT ![c] = "gave_up"]
                stuck == held >= Max /\ Cardinality({x \in Lookups : ld[x] = "given_up"}) >= held
                lets_go == stuck /\ ~Bug("stuck_keeps_line") IN
            /\ load' = ld
            /\ aborted' = [aborted EXCEPT ![c] = ~Bug("give_up_no_abort")]
            /\ look' = IF lets_go THEN LetGo(lk) ELSE lk
            /\ line' = IF lets_go THEN <<>> ELSE line
            /\ UNCHANGED held

\* A render outside its page asks for its page's facts.
Asks(c) ==
    /\ look[c] = "idle"
    /\ CASE Stuck /\ ~Bug("stuck_queues") ->
              /\ look' = [look EXCEPT ![c] = "missed"]
              /\ UNCHANGED <<load, aborted, line, held>>
         [] held < Max /\ line = <<>> ->
              /\ look' = [look EXCEPT ![c] = "loading"]
              /\ load' = [load EXCEPT ![c] = "running"]
              /\ held' = held + 1
              /\ UNCHANGED <<aborted, line>>
         [] OTHER ->
              /\ look' = [look EXCEPT ![c] = "waiting"]
              /\ line' = Append(line, c)
              /\ UNCHANGED <<load, aborted, held>>

\* The render's request ends while its lookup waits or loads.
RequestEnds(c) == GivesUp(c)

App ==
    \/ \E c \in Lookups : Asks(c)
    \/ \E c \in Lookups : RequestEnds(c)

\* The lookup's deadline comes while it waits or loads.
Deadline(c) ==
    /\ ~Bug("no_deadline")
    /\ GivesUp(c)

\* A page load ends: its lookup, still loading, is answered or misses; its place goes to the next
\* lookup in line (a load written off holds none).
LoadEnds(c, ok) ==
    /\ load[c] \in {"running", "given_up", "written_off"}
    /\ LET lk == IF look[c] = "loading"
                 THEN [look EXCEPT ![c] = IF ok THEN "answered" ELSE "missed"]
                 ELSE look
           ld == [load EXCEPT ![c] = "ended"] IN
       IF load[c] = "written_off" \/ Bug("end_keeps_place")
       THEN /\ look' = lk
            /\ load' = ld
            /\ UNCHANGED <<line, held>>
       ELSE LET h == HandOn(lk, ld) IN
            /\ look' = h.look
            /\ load' = h.load
            /\ line' = h.line
            /\ held' = h.held
    /\ LET aborts == \/ Bug("abort_on_answer") /\ ok
                     \/ Bug("abort_on_failure") /\ ~ok IN
       aborted' = IF look[c] = "loading" /\ aborts
                  THEN [aborted EXCEPT ![c] = TRUE] ELSE aborted

\* A load its lookup gave up on is written off: its place goes to the next lookup in line.
WriteOff(c) ==
    /\ load[c] = "given_up"
    /\ ~Bug("no_write_off")
    /\ LET h == HandOn(look, [load EXCEPT ![c] = "written_off"]) IN
       /\ look' = h.look
       /\ load' = h.load
       /\ line' = h.line
       /\ held' = h.held
    /\ UNCHANGED aborted

\* What is owed: each lookup's timers (its deadline while it waits or loads, the write-off while its
\* given-up load holds a place), and each page load ends (what started ends: a load that never ends
\* holds its place until it is written off), a waiting lookup's once it starts.
Owers == Lookups \X {"timer", "load"}
Busy(o) ==
    IF o[2] = "timer" THEN look[o[1]] \in {"waiting", "loading"} \/ load[o[1]] = "given_up"
    ELSE look[o[1]] = "waiting" \/ load[o[1]] \in {"running", "given_up", "written_off"}
OwedBy(o) ==
    IF o[2] = "timer" THEN Deadline(o[1]) \/ WriteOff(o[1])
    ELSE \E ok \in BOOLEAN : LoadEnds(o[1], ok)

\* The timers alone: a lookup settles, and a given-up load's place comes back, even when no page
\* load ever ends.
Timers == Lookups \X {"timer"}

AtMostMax == P!AtMostMax(Cardinality(Counted), Max)
PlacesAreLoads == P!PlacesAreLoads(held, Cardinality(Counted))
WaitsOnlyWhenFull == P!WaitsOnlyWhenFull(line # <<>>, held, Max)
NoneWaitsStuck == P!NoneWaitsStuck(line # <<>>, Stuck)
GivenUpAborts == \A c \in Lookups : P!GivenUpAborts(load[c] = "given_up", aborted[c])
OnlyGivenUpAborts == \A c \in Lookups : P!OnlyGivenUpAborts(aborted[c], look[c] = "gave_up")
MissesAtOnce ==
    [][\A c \in Lookups :
         P!MissesAtOnce(Cardinality(GivenUp) >= Max, look[c], look'[c], load'[c] # "none")]_vars
Settles == \A c \in Lookups : P!Waits(look[c]) ~> P!Settled(look[c])
PlaceComesBack == \A c \in Lookups : P!HeldGivenUp(load[c]) ~> P!PlaceBack(load[c])
====

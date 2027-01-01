---- MODULE KeptFacts ----
\* A page view's kept facts and the holes that ask for them (packages/core/src/server/kept-facts.ts:
\* KeptFacts, KEPT_FACTS_READ; render-page.ts: page_facts_began, page_responded, keep_minted,
\* kept_version, kept_for).
\*
\* One page, on a route that keeps facts (`server`: the build knows it and no universal load
\* changes its page.data), one a universal load can change, or one the build does not know (`dev`):
\* a page's route is the build's, the same on every render. Each visitor is one browser. A visitor's
\* page render begins (the app's step): it notes the write world for its browser, and its server
\* loads read the visitor's data now. Its holes carry the page version of that data. Its response is
\* made (the app's step), 2xx or not: a 2xx page on a route that keeps facts keeps them at the
\* visitor, the page and the version, as of its render's note, replacing what that address held. A
\* write
\* of a visitor (a POST that passes ogygia's handle) begins, changes the visitor's data, and ends;
\* it moves the write world for its browser as it begins and as it ends. A hole asks (the app's
\* step): from a visitor, for a version of any visitor's data (a forged one too), alone, in a batch
\* whose holes all carry that version, in a batch whose holes carry two versions, or from a remote
\* call. When the table lets it read, the facts
\* kept at its address whose browser has not written since their render began are a hit; facts kept
\* there from before a write are dropped, and the hole looks its page up. Time passes (the app's
\* step: one tick), and facts kept for the keep time are gone.
\*
\* The write world (`world.keyed()`) is read for one browser at a time, so it is kept here as each
\* browser's count of moves: facts are fresh while their browser's count is the one their render
\* noted, as `fresh(stamp, [browser])` is while no move of that browser came after the stamp.
\*
\* Not modelled: the heap cap (16 MB, the least recently used go first: a miss, never wrong facts),
\* the write world's 4,096 browsers (past that every kept page view is out of date: a miss), two
\* visitors of one browser (a write puts both out of date), pages but one, and what a hit renders
\* (its parse, the A5 mask, the keys checked against the build: render-page-kept.test.ts).
EXTENDS Prelude, Planted

CONSTANTS Visitors, Writers, MaxWrites, MaxViews, Keep

Data == 0..MaxWrites
Versions == Visitors \X Data
Hows == {"hole", "batch", "mixed", "remote"}

\* route: the page's route. data: each visitor's data on the server now. write: each visitor's
\* write (`idle`, `begun`, `landed`), writes: how many it began. moves: the write world, each
\* browser's moves. render: each visitor's page render in flight, or none; views: how many began.
\* kept: the facts kept, each at its visitor and version, with the moves its render noted, its age,
\* and what its page view was (its 2xx, the writes its render had seen begin and end). shown: the
\* page views whose facts the docs say are kept (2xx, on a route that keeps them), by visitor and
\* version. last: the answer of the hole that just asked, or quiet.
VARIABLES route, data, write, writes, moves, render, views, kept, shown, last

vars == <<route, data, write, writes, moves, render, views, kept, shown, last>>

P == INSTANCE KeptFactsPromise

None == [at |-> "none"]
NoEntry == [at |-> "none", pv |-> <<>>, moves |-> 0, age |-> 0, ok |-> FALSE, seen |-> <<0, 0>>]
Quiet == [at |-> "none", pv |-> <<>>, how |-> "none", got |-> NoEntry]

\* The writes of visitor v its browser has seen begin and end.
Seen(v) == <<writes[v], writes[v] - (IF write[v] = "idle" THEN 0 ELSE 1)>>

Init ==
    /\ route \in {"server", "universal", "dev"}
    /\ data = [v \in Visitors |-> 0]
    /\ write = [v \in Visitors |-> "idle"]
    /\ writes = [v \in Visitors |-> 0]
    /\ moves = [v \in Visitors |-> 0]
    /\ render = [v \in Visitors |-> None]
    /\ views = [v \in Visitors |-> 0]
    /\ kept = {}
    /\ shown = {}
    /\ last = Quiet

\* The write world moves for browser v (or, with a bug, for every browser).
Move(v) ==
    moves' = [u \in Visitors |-> IF u = v \/ Bug("write_moves_all") THEN moves[u] + 1 ELSE moves[u]]

RenderBegins(v) ==
    /\ render[v] = None
    /\ views[v] < MaxViews
    /\ render' = [render EXCEPT ![v] =
                    [at |-> v, d |-> data[v], moves |-> moves[v], seen |-> Seen(v)]]
    /\ views' = [views EXCEPT ![v] = views[v] + 1]
    /\ last' = Quiet
    /\ UNCHANGED <<route, data, write, writes, moves, kept, shown>>

\* Keeps facts at an address, replacing what it held.
Put(set, e) == {x \in set : ~(x.at = e.at /\ x.pv = e.pv)} \cup {e}

RenderAnswers(v, ok) ==
    /\ render[v] # None
    /\ LET r == render[v]
           pv == <<v, r.d>>
           keeps == ok /\ route = "server"
           keeps_bug == \/ Bug("keeps_error") /\ route = "server"
                        \/ Bug("keeps_universal") /\ ok /\ route = "universal"
                        \/ Bug("keeps_in_dev") /\ ok /\ route = "dev"
       IN /\ kept' = IF keeps \/ keeps_bug
                     THEN Put(kept, [at |-> v, pv |-> pv, moves |-> r.moves, age |-> 0, ok |-> ok,
                                     seen |-> r.seen])
                     ELSE kept
          /\ shown' = IF keeps THEN Put(shown, [at |-> v, pv |-> pv, seen |-> r.seen, age |-> 0])
                      ELSE shown
    /\ render' = [render EXCEPT ![v] = None]
    /\ last' = Quiet
    /\ UNCHANGED <<route, data, write, writes, moves, views>>

WriteBegins(v) ==
    /\ v \in Writers
    /\ write[v] = "idle"
    /\ writes[v] < MaxWrites
    /\ write' = [write EXCEPT ![v] = "begun"]
    /\ writes' = [writes EXCEPT ![v] = writes[v] + 1]
    /\ IF Bug("no_move_at_begin") THEN UNCHANGED moves ELSE Move(v)
    /\ last' = Quiet
    /\ UNCHANGED <<route, data, render, views, kept, shown>>

WriteLands(v) ==
    /\ write[v] = "begun"
    /\ write' = [write EXCEPT ![v] = "landed"]
    /\ data' = [data EXCEPT ![v] = data[v] + 1]
    /\ last' = Quiet
    /\ UNCHANGED <<route, writes, moves, render, views, kept, shown>>

WriteEnds(v) ==
    /\ write[v] = "landed"
    /\ write' = [write EXCEPT ![v] = "idle"]
    /\ IF Bug("no_move_at_end") THEN UNCHANGED moves ELSE Move(v)
    /\ last' = Quiet
    /\ UNCHANGED <<route, data, writes, render, views, kept, shown>>

\* A hole of visitor v asks for version pv, alone, in a batch whose holes all carry it, in a batch
\* whose holes carry two versions, or from a remote call.
Asks(v, pv, how) ==
    /\ LET one == how \in {"hole", "batch"}
           reads == \/ how = "hole"
                    \/ how = "batch" /\ ~Bug("batch_never_hits")
                    \/ how = "remote" /\ Bug("remote_reads")
           here == {x \in kept :
                      /\ x.at = v \/ Bug("by_version_alone")
                      /\ x.pv = pv \/ Bug("by_visitor_alone")}
           e == CHOOSE x \in here : TRUE
           fresh == moves[e.at] = e.moves
       IN IF reads /\ here # {} /\ fresh
          THEN /\ last' = [at |-> v, pv |-> pv, how |-> how, got |-> e]
               /\ UNCHANGED kept
          ELSE /\ last' = [at |-> v, pv |-> IF reads \/ one THEN pv ELSE <<>>, how |-> how,
                            got |-> NoEntry]
               /\ kept' = IF reads /\ here # {} THEN kept \ {e} ELSE kept
    /\ UNCHANGED <<route, data, write, writes, moves, render, views, shown>>

\* Time passes: every kept page view is a tick older, and the ones kept for the keep time are gone.
Ticks ==
    /\ kept # {} \/ shown # {}
    /\ LET gone(a) == IF Bug("keeps_too_long") THEN a > Keep ELSE a >= Keep IN
       /\ kept' = {[x EXCEPT !.age = x.age + 1] : x \in {y \in kept : ~gone(y.age + 1)}}
       /\ shown' = {[x EXCEPT !.age = x.age + 1] : x \in {y \in shown : y.age + 1 < Keep}}
    /\ last' = Quiet
    /\ UNCHANGED <<route, data, write, writes, moves, render, views>>

App ==
    \/ \E v \in Visitors : RenderBegins(v)
    \/ \E v \in Visitors, ok \in BOOLEAN : RenderAnswers(v, ok)
    \/ \E v \in Visitors : WriteBegins(v)
    \/ \E v \in Visitors : WriteLands(v)
    \/ \E v \in Visitors : WriteEnds(v)
    \/ \E v \in Visitors, pv \in Versions, how \in Hows : Asks(v, pv, how)
    \/ Ticks

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

Hit == last.got # NoEntry

OwnVisitor == P!OwnVisitor(Hit, last.got.at, last.at)
ItsVersion == P!ItsVersion(Hit, last.got.pv, last.pv)
FromAnswered == P!FromAnswered(Hit, last.got.ok)
OnlyKeptRoutes == P!OnlyKeptRoutes(Hit, route = "server")
NoWriteSince == P!NoWriteSince(Hit, last.got.seen, Seen(last.at))
WithinKeep == P!WithinKeep(Hit, last.got.age, Keep)
ByTheTable == P!ByTheTable(Hit, last.how # "mixed", last.how = "remote")
HitsWhenKept ==
    P!HitsWhenKept(
        \E s \in shown : s.at = last.at /\ s.pv = last.pv /\ s.seen = Seen(last.at),
        last.how \in {"hole", "batch"},
        Hit)
====

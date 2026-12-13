---- MODULE HistoryPlace ----
\* The SPA router's place in the visitor's history against the page on screen, under a guard that
\* judges each Back and Forward (packages/core/src/runtime/router.ts: RouterHistory's place, landed,
\* arrive, refuse, current and commit, and SpaRouter.on_pop).
\*
\* The visitor clicks a link (a new page goes in on a new entry) or presses Back or Forward. The app
\* pushes an entry of its own (`history.pushState`, at an address of its own: the router hears
\* nothing), with a state of its own or with the state of the entry it is on copied into it (as
\* `{ ...history.state }` does, the router's id with it: the router then takes both for one), or
\* writes its own state over the entry the browser is on (`history.replaceState`), and sets its
\* guard (a `beforeNavigate` that cancels every Back and Forward, or lets each through). The browser
\* keeps its steps in one line, in the order they were asked for, and takes them one at a time from
\* wherever it is: a step past either end goes nowhere and fires nothing; one that lands fires the
\* router's popstate. The router knows an entry by the id it writes into its state, and again by the
\* browser's key for it (the Navigation API's, in every engine the rig runs) once the app wrote over
\* that state; an entry it never met starts a line of its own, and it counts the entries of a line
\* apart by their index. On a popstate it says whether the step is the visitor's (`landed`): its own
\* step back, and a step onto the page's own entry, move the page nowhere. A visitor's step leaves
\* the page (`leave`: where it is is kept) and is judged: a step the guard lets through loads the
\* page at its address on that entry (every address differs, so no page stays: History holds the
\* page an entry shows), and one it refuses steps the browser back to the page's entry
\* (`history.go`, the router's own step), when a line holds both. While its step is out, a step of
\* the visitor's that lands where its step can no longer land from (past its line's ends) ends the
\* router's wait for it. The design tells the router's own step from the visitor's by whose it is;
\* the code guesses it by where it lands (`guesses_own_step`, #2885).
\*
\* Each step of the router is walked whole, from its popstate to its page in. Not modelled: a step
\* the browser takes while a page loads (Navigation holds its races), a link clicked or an entry
\* pushed while a step is in the line, an engine with no Navigation API (the router then ends its
\* step on an entry it does not know: router-history-guard.test.ts), a refresh, a fragment link, an
\* entry of another document, a hand-off, a Back or Forward of more than one entry, and the app's
\* own state on an entry and the address of the router's entry once the app copied its state into
\* another (History holds them, #2887).
EXTENDS Prelude, Planted, Integers

CONSTANTS MaxSteps

\* hist: the browser's entries; each has an address (n), the router's entry the browser's key names
\* (e, 0: never met), the router's entry the id in its state names (id, 0: none), and the router's
\* entry it is, the one the router first knew it by (was, 0: never met; no step reads it: it is what
\* the place is held to). at: the entry the browser is on. ents: the router's entries, each on a
\* line at an index. tops: the last index each line still has. cur: the router's entry of the page
\* on screen. place: where the router says the browser is (kind "on", "off" or "returning"; at, the
\* page's entry; pos, the browser's; by, the router's step on its way). line: the browser's steps
\* asked for and not yet taken, each a `by` and whose ("visitor" or "router"). guard: what the app's
\* guard does ("cancels", "lets"). screen: the address of the page on screen. made: the addresses
\* made. credit: the visitor's steps that landed less the times the guard was asked. last: the last
\* step, its kind, whose step landed ("" when none did), whether it landed on the page's own entry,
\* whether the guard was asked, whether the page was left, and the page fetched (0: none). steps:
\* the visitor's and the app's steps taken.
VARIABLES hist, at, ents, tops, cur, place, line, guard, screen, made, credit, last, steps

vars == <<hist, at, ents, tops, cur, place, line, guard, screen, made, credit, last, steps>>

P == INSTANCE HistoryPlacePromise

Entry(n, e, id) == [n |-> n, e |-> e, id |-> id, was |-> id]
Place(kind, a, p, by) == [kind |-> kind, at |-> a, pos |-> p, by |-> by]
On(a) == Place("on", a, a, 0)
Last(kind, who, own, asked, left, fetched) ==
    [kind |-> kind, who |-> who, own |-> own, asked |-> asked, left |-> left, fetched |-> fetched]

Init ==
    /\ hist = <<Entry(1, 1, 1)>>
    /\ at = 1
    /\ ents = <<[line |-> 1, index |-> 0]>>
    /\ tops = <<0>>
    /\ cur = 1
    /\ place = On(1)
    /\ line = <<>>
    /\ guard \in {"cancels", "lets"}
    /\ screen = 1
    /\ made = 1
    /\ credit = 0
    /\ last = Last("start", "", FALSE, FALSE, FALSE, 0)
    /\ steps = 0

\* The router's own view: the browser's entries, its entries and lines, the page's entry, its
\* place, and the browser's line.
View(l) == [h |-> hist, ents |-> ents, tops |-> tops, cur |-> cur, place |-> place, line |-> l]

SameLine(v, f, t) == v.ents[f].line = v.ents[t].line
Dist(v, f, t) == v.ents[t].index - v.ents[f].index

\* The step `by` from entry `from` lands on an index its line still has.
Lands(v, from, by) ==
    LET i == v.ents[from].index + by
    IN i >= 0 /\ i <= v.tops[v.ents[from].line]

\* The router's entry the browser's key names for entry i (0: none).
Keyed(v, i) == IF Bug("forgets_key") THEN 0 ELSE v.h[i].e

\* The browser is on entry i, which no id names: the router's own the key names, or else a new
\* entry of its own on a line of its own; its id goes into the state.
Adopt(v, i) ==
    IF Keyed(v, i) # 0
    THEN [v EXCEPT !.h[i].id = Keyed(v, i)]
    ELSE [v EXCEPT !.ents = Append(@, [line |-> Len(v.tops) + 1, index |-> 0]),
                   !.tops = Append(@, 0),
                   !.h[i].e = Len(v.ents) + 1,
                   !.h[i].id = Len(v.ents) + 1,
                   !.h[i].was = IF @ = 0 THEN Len(v.ents) + 1 ELSE @]

\* The page and the browser are on entry e.
Settle(v, e) == [v EXCEPT !.cur = e, !.place = On(e)]

\* The router reads its entry of the page on screen (`current`), the browser on entry i: one no id
\* names is adopted, and one it never met is the page's from now on.
Read(v, i) ==
    IF v.h[i].id # 0 THEN v
    ELSE LET a == Adopt(v, i)
         IN IF Keyed(v, i) = 0 THEN Settle(a, a.h[i].id) ELSE a

\* The browser is on entry p (the router's e): it steps to the page's entry a when a line holds both.
Toward(v, a, p) ==
    IF ~SameLine(v, p, a) THEN [v EXCEPT !.place = Place("off", a, p, 0)]
    ELSE IF Dist(v, p, a) = 0 THEN [v EXCEPT !.place = On(a)]
    ELSE [v EXCEPT !.place = Place("returning", a, p, Dist(v, p, a)),
                   !.line = IF Bug("never_returns") THEN @
                            ELSE Append(@, [by |-> Dist(v, p, a), who |-> "router"])]

\* A step onto e the guard let through: the page goes to it.
Arrive(v, e) ==
    IF v.place.kind = "returning" /\ Lands(v, e, v.place.by)
    THEN [v EXCEPT !.place = Place("returning", e, e, v.place.by)]
    ELSE [v EXCEPT !.place = On(e)]

\* The popstate on the router's entry e, of a step `who` asked for: whether it is the visitor's, and
\* the view after. The router's own step is never the visitor's: it steps on toward the page's entry.
\* A step of the visitor's onto the page's own entry moves the page nowhere; while the router's step
\* is out, it waits on for it only when that step can still land from there.
\* (With guesses_own_step, as main does: while a step of its own is out, a step that lands where
\* that step would, by the router's lines, is taken for its own, and any other for the visitor's.)
Landed(v, e, who) ==
    LET s == v.place
    IN IF Bug("guesses_own_step")
       THEN IF s.kind # "returning"
            THEN IF e # s.at \/ Bug("no_own_shortcut")
                 THEN [v |-> v, judge |-> TRUE]
                 ELSE [v |-> IF Bug("own_left_off") THEN v ELSE [v EXCEPT !.place = On(e)],
                       judge |-> FALSE]
            ELSE IF ~SameLine(v, s.pos, e) \/ Dist(v, s.pos, e) # s.by \/ Bug("own_step_judged")
            THEN [v |-> v, judge |-> TRUE]
            ELSE [v |-> Toward(v, s.at, e), judge |-> FALSE]
       ELSE IF who = "router"
       THEN IF Bug("own_step_judged")
            THEN [v |-> v, judge |-> TRUE]
            ELSE [v |-> Toward(v, s.at, e), judge |-> FALSE]
       ELSE IF e # s.at \/ Bug("no_own_shortcut")
       THEN [v |-> v, judge |-> TRUE]
       ELSE IF s.kind = "returning"
       THEN [v |-> Arrive(v, e), judge |-> FALSE]
       ELSE [v |-> IF Bug("own_left_off") THEN v ELSE [v EXCEPT !.place = On(e)],
             judge |-> FALSE]

\* A step onto e the guard refused: the browser steps back to the page's entry.
Refuse(v, e) ==
    IF Bug("refuse_stays") THEN v
    ELSE IF v.place.kind = "returning" /\ Lands(v, e, v.place.by)
    THEN [v EXCEPT !.place = Place("returning", v.place.at, e, v.place.by)]
    ELSE Toward(v, v.place.at, e)

Put(v) ==
    /\ hist' = v.h
    /\ ents' = v.ents
    /\ tops' = v.tops
    /\ cur' = v.cur
    /\ place' = v.place
    /\ line' = v.line

Step ==
    /\ steps < MaxSteps
    /\ steps' = steps + 1

\* The visitor clicks a link: the router reads its entry of the page on screen, and a new page goes
\* in on a new entry after the browser's (as the router knows it: its place).
Link ==
    /\ Step
    /\ line = <<>>
    /\ place.kind # "returning"
    /\ LET v == Read(View(line), at)
           b == IF v.place.kind = "on" THEN v.place.at ELSE v.place.pos
           e == Len(v.ents) + 1
           l == v.ents[b].line
           k == v.ents[b].index + 1
       IN Put([v EXCEPT !.h = Append(SubSeq(@, 1, at), Entry(made + 1, e, e)),
                        !.ents = Append(@, [line |-> l, index |-> k]),
                        !.tops[l] = k,
                        !.cur = e,
                        !.place = On(e)])
    /\ at' = at + 1
    /\ screen' = made + 1
    /\ made' = made + 1
    /\ last' = Last("link", "", FALSE, FALSE, TRUE, made + 1)
    /\ UNCHANGED <<guard, credit>>

\* The app pushes an entry of its own, at an address of its own: with a state of its own, or with
\* the state of the entry the browser is on copied into it (`keep`), the router's id with it.
AppPush(keep) ==
    /\ Step
    /\ line = <<>>
    /\ hist' = Append(SubSeq(hist, 1, at),
                       [Entry(made + 1, 0, IF keep THEN hist[at].id ELSE 0) EXCEPT !.was = 0])
    /\ at' = at + 1
    /\ made' = made + 1
    /\ last' = Last(IF keep THEN "push kept" ELSE "push", "", FALSE, FALSE, FALSE, 0)
    /\ UNCHANGED <<ents, tops, cur, place, line, guard, screen, credit>>

\* The app writes its own state over the entry the browser is on: the router's id is gone from it.
AppReplace ==
    /\ Step
    /\ hist' = [hist EXCEPT ![at].id = 0]
    /\ last' = Last("replace", "", FALSE, FALSE, FALSE, 0)
    /\ UNCHANGED <<at, ents, tops, cur, place, line, guard, screen, made, credit>>

\* The app's guard cancels every Back and Forward, or lets each through.
SetGuard(g) ==
    /\ Step
    /\ guard # g
    /\ guard' = g
    /\ last' = Last("guard", "", FALSE, FALSE, FALSE, 0)
    /\ UNCHANGED <<hist, at, ents, tops, cur, place, line, screen, made, credit>>

\* The visitor presses Back (-1) or Forward (1): the browser takes it in its turn.
Press(by) ==
    /\ Step
    /\ line' = Append(line, [by |-> by, who |-> "visitor"])
    /\ last' = Last("press", "", FALSE, FALSE, FALSE, 0)
    /\ UNCHANGED <<hist, at, ents, tops, cur, place, guard, screen, made, credit>>

\* The browser takes the first step of its line. One past either end goes nowhere. One that lands on
\* entry i fires the router's popstate: the router finds the entry its id names (its key names it
\* from then on) or adopts it, says whether the step is the visitor's, and if it is, leaves the page
\* and asks the guard: a step let through loads the page at its address there, and one refused steps
\* back.
Browse ==
    /\ line # <<>>
    /\ LET s == Head(line)
           i == at + s.by
       IN IF i < 1 \/ i > Len(hist)
          THEN /\ line' = Tail(line)
               /\ last' = Last("nowhere", "", FALSE, FALSE, FALSE, 0)
               /\ UNCHANGED <<hist, at, ents, tops, cur, place, screen, credit>>
          ELSE LET v0 == View(Tail(line))
                   v1 == IF hist[i].id # 0
                         THEN [v0 EXCEPT !.h[i].e = hist[i].id,
                                         !.h[i].was = IF @ = 0 THEN hist[i].id ELSE @]
                         ELSE Adopt(v0, i)
                   e == v1.h[i].id
                   L == Landed(v1, e, s.who)
                   own == e = cur
                   moved == IF s.who = "visitor" THEN 1 ELSE 0
               IN /\ at' = i
                  /\ IF ~L.judge
                     THEN /\ Put(L.v)
                          /\ UNCHANGED screen
                          /\ credit' = credit + moved
                          /\ last' = Last("browse", s.who, own, FALSE, FALSE, 0)
                     ELSE IF own
                     THEN /\ Put([L.v EXCEPT !.cur = e, !.place = Arrive(L.v, e).place])
                          /\ UNCHANGED screen
                          /\ credit' = credit + moved
                          /\ last' = Last("browse", s.who, own, FALSE, TRUE, 0)
                     ELSE IF guard = "cancels"
                     THEN /\ Put(Refuse(L.v, e))
                          /\ UNCHANGED screen
                          /\ credit' = credit + moved - 1
                          /\ last' = Last("browse", s.who, own, TRUE, TRUE, 0)
                     ELSE /\ Put([Arrive(L.v, e) EXCEPT !.cur = e])
                          /\ screen' = hist[i].n
                          /\ credit' = credit + moved - 1
                          /\ last' = Last("browse", s.who, own, TRUE, TRUE, hist[i].n)
    /\ UNCHANGED <<guard, made, steps>>

App ==
    \/ Link
    \/ AppPush(FALSE)
    \/ AppPush(TRUE)
    \/ AppReplace
    \/ \E g \in {"cancels", "lets"} : SetGuard(g)
    \/ Press(-1)
    \/ Press(1)

\* What is owed: the browser takes the steps in its line, and the router's own step back lands.
Owers == {"browser"}
Busy(o) == line # <<>> \/ place.kind = "returning"
OwedBy(o) == Browse

Pending == line # <<>> \/ place.kind = "returning"
\* The router's entry the browser is on, as it knows it: by the id in its state, else by its key.
Here == IF hist[at].id # 0 THEN hist[at].id ELSE hist[at].e

OnPage == Here = cur
CanStep == Here # 0 /\ SameLine(View(line), Here, cur)

AtMostOnce == P!AtMostOnce(credit, last.who = "router" /\ last.asked)
MovesNowhere == P!MovesNowhere(last.own, last.left)
KnowsWhere ==
    P!KnowsWhere(
        /\ place.at = cur
        /\ ~Pending /\ place.kind = "on" => hist[at].was \in {place.at, 0}
        /\ ~Pending /\ place.kind = "off" => hist[at].was \in {place.pos, 0})
Returns == ~P!Back(Pending, OnPage, CanStep) ~> P!Back(Pending, OnPage, CanStep)
====

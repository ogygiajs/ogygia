---- MODULE HistoryPlace ----
\* The SPA router's place in the visitor's history against the page on screen, under a guard that
\* judges each Back and Forward (packages/core/src/runtime/router.ts: RouterHistory's place, landed,
\* arrive, refuse, current and commit, and SpaRouter.on_pop).
\*
\* The visitor clicks a link (a new page goes in on a new entry) or presses Back or Forward. The app
\* pushes an entry of its own (`history.pushState`, at an address of its own: the router hears
\* nothing), with a state of its own or with the state of the entry it is on copied into it (as
\* `{ ...history.state }` does, the router's id with it: the browser's key for the copy is not the
\* one the router last saw that entry by, so the router takes the copy for an entry with no id,
\* #2887), or writes its own state over the entry the browser is on (`history.replaceState`), and sets its
\* guard (a `beforeNavigate` that cancels every Back and Forward, or lets each through). The browser
\* keeps its steps in one line, in the order they were asked for, and takes them one at a time: a
\* Back or Forward from wherever it is, past either end going nowhere; a step to an entry by its key
\* (`navigation.traverseTo`) onto that entry, going nowhere when the browser is already on it or has
\* no entry with that key. A step that lands fires its `navigate` event, with the `info` it was
\* asked with, then the router's popstate. The router knows an entry by the id it writes into its
\* state while the browser's key for it is the one it last saw that entry by, and again by that key
\* (the Navigation API's, in every engine the rig runs) once the app wrote over that state; it keeps, for each of its entries, the key of the browser's
\* entry it last saw it on. On a popstate it says whether the step is the visitor's (`landed`): its
\* own step back carries its mark (the `info` of its `navigate` event), so a landing with the mark
\* is the router's, wherever and however late it lands, and one without it the visitor's; a step of
\* the visitor's onto the page's own entry moves the page nowhere. A visitor's step leaves the page
\* (`leave`: where it is is kept) and is judged: a step the guard lets through loads the page at its
\* address on that entry (every address differs, so no page stays: History holds the page an entry
\* shows), and one it refuses steps the browser back to the page's entry by its key (the router's
\* own step), unless the browser no longer has that entry. Its step is out until it lands: while it
\* is, a refused step waits on for it, and a step let through moves the page on, so once its step
\* lands, the router steps on to the page's new entry. A step of its own that goes nowhere is done
\* (the browser settles its `finished`): the router steps on from where the browser is to the
\* page's entry, unless the browser is on it (by its key).
\*
\* Each step of the router is walked whole, from its popstate to its page in. Not modelled: a step
\* the browser takes while a page loads (Navigation holds its races), a link clicked or an entry
\* pushed while a step is in the line, a step of the router's the browser drops (the router stops
\* waiting for it after its time: router-history-own-step.test.ts), an engine with no Navigation
\* API (the router's step is then a move counted on its lines: router-history-guard.test.ts, and
\* a copied state is not told from its source's), a refresh, a fragment link, an entry of another
\* document, a hand-off, a Back or Forward of more than one entry, and the app's own state on an
\* entry (History holds it).
EXTENDS Prelude, Planted, Integers

CONSTANTS MaxSteps

\* hist: the browser's entries; each has an address (n), the router's entry the browser's key names
\* (e, 0: never met), the router's entry the id in its state names (id, 0: none), and the router's
\* entry it is, the one the router first knew it by (was, 0: never met; no step reads it: it is what
\* the place is held to). at: the entry the browser is on. ents: the router's entries, each on a
\* line at an index (only the planted guess reads them), with the browser's entry whose key it last
\* saw it by (key). cur: the router's entry of the page on screen. place: where the router says the
\* browser is (kind "on", "off" or "returning"; at, the page's entry; pos, the browser's; to, the
\* entry the router's step on its way goes to; by, that step counted on the router's lines, which
\* only the planted guess reads; sid, that step's number). sent: the router's steps sent. line: the
\* browser's steps asked for and not yet taken, each a Back or Forward `by`, or a step `to` a
\* browser entry by its key (the router's, numbered `sid`, with its mark), and whose ("visitor" or
\* "router").
\* guard: what the app's guard does ("cancels", "lets"). screen: the address of the page on screen.
\* made: the addresses made. credit: the visitor's steps that landed less the times the guard was
\* asked. last: the last step, its kind, whose step landed ("" when none did), whether it landed on
\* the page's own entry, whether the guard was asked, whether the page was left, and the page
\* fetched (0: none). steps: the visitor's and the app's steps taken.
VARIABLES hist, at, ents, cur, place, sent, line, guard, screen, made, credit, last, steps

vars == <<hist, at, ents, cur, place, sent, line, guard, screen, made, credit, last, steps>>

P == INSTANCE HistoryPlacePromise

Entry(n, e, id) == [n |-> n, e |-> e, id |-> id, was |-> id]
Place(kind, a, p, to, by, sid) ==
    [kind |-> kind, at |-> a, pos |-> p, to |-> to, by |-> by, sid |-> sid]
On(a) == Place("on", a, a, 0, 0, 0)
\* The place p, on entry e of the browser's: the page's at, the browser's pos.
Moved(p, a, e) == [p EXCEPT !.at = a, !.pos = e]
Last(kind, who, own, asked, left, fetched) ==
    [kind |-> kind, who |-> who, own |-> own, asked |-> asked, left |-> left, fetched |-> fetched]

Init ==
    /\ hist = <<Entry(1, 1, 1)>>
    /\ at = 1
    /\ ents = <<[line |-> 1, index |-> 0, key |-> 1]>>
    /\ cur = 1
    /\ place = On(1)
    /\ sent = 0
    /\ line = <<>>
    /\ guard \in {"cancels", "lets"}
    /\ screen = 1
    /\ made = 1
    /\ credit = 0
    /\ last = Last("start", "", FALSE, FALSE, FALSE, 0)
    /\ steps = 0

\* The router's own view: the browser's entries and the one it is on, its entries, the page's entry,
\* its place, its steps sent, and the browser's line.
View(l) == [h |-> hist, b |-> at, ents |-> ents, cur |-> cur, place |-> place, sent |-> sent,
            line |-> l]

SameLine(v, f, t) == v.ents[f].line = v.ents[t].line
Dist(v, f, t) == v.ents[t].index - v.ents[f].index

\* The id in entry i's state names the router's entry the browser is on: the router last saw that
\* entry by i's key. An id copied into an entry the app pushed names none (#2887).
Names(v, i) == v.h[i].id # 0 /\ v.ents[v.h[i].id].key = v.h[i].n

\* The router's entry the browser's key names for entry i (0: none).
Keyed(v, i) == IF Bug("forgets_key") THEN 0 ELSE v.h[i].e

\* The browser is on entry i, which no id names (or one copied into it): the router's own the key names, or else a new
\* entry of its own on a line of its own; its id goes into the state.
Adopt(v, i) ==
    IF Keyed(v, i) # 0
    THEN [v EXCEPT !.h[i].id = Keyed(v, i)]
    ELSE [v EXCEPT !.ents = Append(@, [line |-> Len(v.ents) + 1, index |-> 0, key |-> v.h[i].n]),
                   !.h[i].e = Len(v.ents) + 1,
                   !.h[i].id = Len(v.ents) + 1,
                   !.h[i].was = IF @ = 0 THEN Len(v.ents) + 1 ELSE @]

\* The page and the browser are on entry e.
Settle(v, e) == [v EXCEPT !.cur = e, !.place = On(e)]

\* The router reads its entry of the page on screen (`current`), the browser on entry i: one no id
\* names is adopted, and one it never met is the page's from now on.
Read(v, i) ==
    IF Names(v, i) THEN v
    ELSE LET a == Adopt(v, i)
         IN IF Keyed(v, i) = 0 THEN Settle(a, a.h[i].id) ELSE a

\* The index of the browser's entry with key k (its address, made once), 0 when it has none.
IndexOf(k) ==
    IF \E j \in 1..Len(hist) : hist[j].n = k THEN CHOOSE j \in 1..Len(hist) : hist[j].n = k ELSE 0

\* The browser is on the router's entry p: it steps to the page's entry a, by its key, unless it is
\* on a already (by its key), or has no entry with that key any more (the app pushed over it).
Toward(v, a, p) ==
    IF a = p \/ v.ents[a].key = v.h[v.b].n THEN [v EXCEPT !.place = On(a)]
    ELSE IF ~\E j \in 1..Len(v.h) : v.h[j].n = v.ents[a].key
    THEN [v EXCEPT !.place = Place("off", a, p, 0, 0, 0)]
    ELSE [v EXCEPT !.place = Place("returning", a, p, a,
                                   IF SameLine(v, p, a) THEN Dist(v, p, a) ELSE 0, v.sent + 1),
                   !.sent = @ + 1,
                   !.line = IF Bug("never_returns") THEN @
                            ELSE Append(@, [by |-> 0, to |-> v.ents[a].key, sid |-> v.sent + 1,
                                            who |-> "router"])]

\* A step onto e the guard let through: the page goes to it, and a step of the router's still out
\* goes on where it goes.
Arrive(v, e) ==
    IF v.place.kind = "returning"
    THEN [v EXCEPT !.place = Moved(@, e, e)]
    ELSE [v EXCEPT !.place = On(e)]

\* The popstate on the router's entry e, of a step `who` asked for: whether it is the visitor's,
\* and the view after. The router's own step (its mark) is never the visitor's: it steps on toward
\* the page's entry, if the page went on meanwhile. A step of the visitor's onto the page's own
\* entry moves the page nowhere; while the router's step is out, it waits on for it.
\* (With guesses_own_step, as main did before #2885: while a step of its own is out, a step that
\* lands where that step would, by the router's lines, from where the browser was, is taken for its
\* own, and any other for the visitor's.)
\* (With ends_on_landing, as #2885's first fix did, the router tells its step by where it lands, not
\* by its mark: a landing on the entry its step goes to, while it is out, is the router's, and any
\* other the visitor's.)
Landed(v, e, who) ==
    LET s == v.place
        mine == IF Bug("ends_on_landing") THEN s.kind = "returning" /\ e = s.to
                ELSE who = "router"
    IN IF s.kind = "returning" /\ Bug("guesses_own_step")
       THEN IF SameLine(v, s.pos, e) /\ s.by # 0 /\ Dist(v, s.pos, e) = s.by
            THEN [v |-> Toward(v, s.at, e), judge |-> FALSE]
            ELSE [v |-> v, judge |-> TRUE]
       ELSE IF mine
       THEN IF Bug("own_step_judged")
            THEN [v |-> v, judge |-> TRUE]
            ELSE IF Bug("stops_short")
            THEN [v |-> [v EXCEPT !.place = On(e)], judge |-> FALSE]
            ELSE [v |-> Toward(v, s.at, e), judge |-> FALSE]
       ELSE IF e # s.at \/ Bug("no_own_shortcut")
       THEN [v |-> v, judge |-> TRUE]
       ELSE [v |-> Arrive(v, e), judge |-> FALSE]

\* A step onto e the guard refused: the browser steps back to the page's entry, or a step of the
\* router's already out takes it there.
Refuse(v, e) ==
    IF Bug("refuse_stays") THEN v
    ELSE IF v.place.kind = "returning"
    THEN [v EXCEPT !.place = Moved(@, @.at, e)]
    ELSE Toward(v, v.place.at, e)

Put(v) ==
    /\ hist' = v.h
    /\ ents' = v.ents
    /\ cur' = v.cur
    /\ place' = v.place
    /\ sent' = v.sent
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
                        !.ents = Append(@, [line |-> l, index |-> k, key |-> made + 1]),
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
    /\ UNCHANGED <<ents, cur, place, sent, line, guard, screen, credit>>

\* The app writes its own state over the entry the browser is on: the router's id is gone from it.
AppReplace ==
    /\ Step
    /\ hist' = [hist EXCEPT ![at].id = 0]
    /\ last' = Last("replace", "", FALSE, FALSE, FALSE, 0)
    /\ UNCHANGED <<at, ents, cur, place, sent, line, guard, screen, made, credit>>

\* The app's guard cancels every Back and Forward, or lets each through.
SetGuard(g) ==
    /\ Step
    /\ guard # g
    /\ guard' = g
    /\ last' = Last("guard", "", FALSE, FALSE, FALSE, 0)
    /\ UNCHANGED <<hist, at, ents, cur, place, sent, line, screen, made, credit>>

\* The visitor presses Back (-1) or Forward (1): the browser takes it in its turn.
Press(by) ==
    /\ Step
    /\ line' = Append(line, [by |-> by, to |-> 0, sid |-> 0, who |-> "visitor"])
    /\ last' = Last("press", "", FALSE, FALSE, FALSE, 0)
    /\ UNCHANGED <<hist, at, ents, cur, place, sent, guard, screen, made, credit>>

\* The browser takes the first step of its line. A Back or Forward past either end goes nowhere, and
\* so does a step to the entry the browser is on or no longer has: the router's, while it is still
\* the one out, is done, and the router steps on from where the browser is. One that lands on entry
\* i fires the router's popstate: the router finds the entry its id names (its key names it from
\* then on) or adopts it, keeps the key it saw it by, says whether the step is the visitor's, and if
\* it is, leaves the page and asks the guard: a step let through loads the page at its address
\* there, and one refused steps back.
Browse ==
    /\ line # <<>>
    /\ LET s == Head(line)
           i == IF s.who = "router" THEN IndexOf(s.to) ELSE at + s.by
       IN IF i < 1 \/ i > Len(hist) \/ i = at
          THEN /\ IF s.who = "router" /\ place.kind = "returning" /\ place.sid = s.sid
                  THEN Put(Toward(View(Tail(line)), place.at, place.pos))
                  ELSE /\ line' = Tail(line)
                       /\ UNCHANGED <<hist, ents, cur, place, sent>>
               /\ last' = Last("nowhere", "", FALSE, FALSE, FALSE, 0)
               /\ UNCHANGED <<at, screen, credit>>
          ELSE LET v0 == [View(Tail(line)) EXCEPT !.b = i]
                   v1 == IF Names(v0, i)
                         THEN [v0 EXCEPT !.h[i].e = hist[i].id,
                                         !.h[i].was = IF @ = 0 THEN hist[i].id ELSE @]
                         ELSE Adopt(v0, i)
                   e == v1.h[i].id
                   L == Landed([v1 EXCEPT !.ents[e].key = hist[i].n], e, s.who)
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
Here == IF Names(View(line), at) THEN hist[at].id ELSE hist[at].e

OnPage == Here = cur
\* The router can step back to the page's entry: it knows the entry the browser is on, and the
\* browser still has the page's.
CanStep == Here # 0 /\ \E j \in 1..Len(hist) : hist[j].was = cur

AtMostOnce == P!AtMostOnce(credit, last.who = "router" /\ last.asked)
MovesNowhere == P!MovesNowhere(last.own, last.left)
KnowsWhere ==
    P!KnowsWhere(
        /\ place.at = cur
        /\ ~Pending /\ place.kind = "on" => hist[at].was \in {place.at, 0}
        /\ ~Pending /\ place.kind = "off" => hist[at].was \in {place.pos, 0})
Returns == ~P!Back(Pending, OnPage, CanStep) ~> P!Back(Pending, OnPage, CanStep)
====

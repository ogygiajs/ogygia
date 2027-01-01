---- MODULE History ----
\* The SPA router's entries of the visitor's history (packages/core/src/runtime/router.ts:
\* RouterHistory, SpaRouter.on_pop, the fragment branch of #on_click, and the commit of a page that
\* goes in), with entries the app writes itself and fragment links.
\*
\* The visitor clicks a link (to another page: it goes in on a new entry; to the address bar's page:
\* it goes in again on the same one), a link to a fragment of the page no element has (the router
\* writes the new entry), or one to a fragment an element has (the browser writes it, and the router
\* hears its popstate), or steps Back or Forward. The app writes over the entry the browser is on
\* (`history.replaceState`), with a state of its own. The
\* router keeps, for each entry it made or met, the address it last read there, and knows an entry
\* again by the browser's key for it (the Navigation API's, in every engine the rig runs), even
\* after the app wrote over its state. It meets an entry when it reads its entry of the page on
\* screen (`current`: a click reads it) or when a Back or Forward lands on it, and marks the entry
\* then (its id beside the app's state). A Back or Forward onto the page's own entry moves nothing;
\* onto another, the page stays when the address is the one the router read for the page on screen
\* and the page on screen is one the entry may show (the one it showed, or the one its address
\* names), and else the page at its address goes in.
\*
\* Each navigation is walked whole, from its click to its page in (Navigation holds its steps and
\* its races). Not modelled: a guard that cancels a Back or Forward, and the router's step back that
\* follows (router-history-guard.test.ts walks those at random), an entry of another document, a
\* hand-off to the browser, a Back or Forward of more than one entry, a link to a fragment the
\* address bar already has (a refresh), an entry the app pushes (`history.pushState`: it grows the
\* states past what one run checks quickly), and addresses that differ only by their query.
EXTENDS Prelude, Planted

CONSTANTS Pages, MaxSteps

\* hist: the browser's entries; each has an address (its page) and a fragment ("", "missing": one
\* no element has, "there": one an element has), the router's entry it is by the browser's key (0:
\* never met), whether its state carries the router's mark, what of the app's state it carries
\* ("none", "kept", "lost"), and the page it shows (the page that went in on it, the page on screen
\* when a fragment link or the app wrote it).
\* at: the entry the browser is on. screen: the page on screen. cur: the router's entry of the page
\* on screen. url: for each router entry, the page it last read there. steps: the steps taken. last:
\* the last step, the page it fetched ("" when none), and how a Back or Forward landed ("own": on
\* the page's own entry, "kept": the page stayed, "loaded": the page at its address went in).
VARIABLES hist, at, screen, cur, url, steps, last

vars == <<hist, at, screen, cur, url, steps, last>>

P == INSTANCE HistoryPromise

Entry(addr, frag, e, mark, app, shows) ==
    [addr |-> addr, frag |-> frag, e |-> e, mark |-> mark, app |-> app, shows |-> shows]

Init ==
    /\ \E p \in Pages :
        /\ screen = p
        /\ hist = <<Entry(p, "", 1, TRUE, "none", p)>>
        /\ url = <<p>>
    /\ at = 1
    /\ cur = 1
    /\ steps = 0
    /\ last = [kind |-> "start", fetched |-> "", landed |-> ""]

\* The router's view: its entries' addresses, its entry of the page on screen, and the browser's.
View == [h |-> hist, u |-> url, c |-> cur]

\* The router meets entry i: one it knows by the browser's key is marked again and its address read;
\* one it never met is a new entry of its own, at its address.
Meet(v, i) ==
    IF v.h[i].mark THEN v
    ELSE IF v.h[i].e # 0
    THEN [v EXCEPT !.h[i].mark = TRUE, !.h[i].app = IF @ = "kept" /\ Bug("drops_app_state")
                                                     THEN "lost" ELSE @,
                   !.u[v.h[i].e] = v.h[i].addr]
    ELSE [v EXCEPT !.h[i].mark = TRUE, !.h[i].e = Len(v.u) + 1,
                   !.h[i].app = IF @ = "kept" /\ Bug("drops_app_state") THEN "lost" ELSE @,
                   !.u = Append(@, v.h[i].addr)]

\* The router reads its entry of the page on screen (`current`), the browser on `at`: it meets the
\* entry, and one it never met is the page's from now on.
Read(v) ==
    LET m == Meet(v, at)
    IN IF v.h[at].e = 0 THEN [m EXCEPT !.c = m.h[at].e] ELSE m

\* A page `p` goes in on a new entry after the browser's, fragment `frag`, showing `shows`.
Push(v, p, frag, shows) ==
    /\ hist' = Append(SubSeq(v.h, 1, at), Entry(p, frag, Len(v.u) + 1, TRUE, "none", shows))
    /\ url' = Append(v.u, p)
    /\ cur' = Len(v.u) + 1
    /\ at' = at + 1

Step ==
    /\ steps < MaxSteps
    /\ steps' = steps + 1

\* The visitor clicks a link to page t: it goes in, on a new entry, or on the same one when t is
\* the address bar's page.
Link(t) ==
    /\ Step
    /\ LET v == Read(View)
       IN IF t = hist[at].addr
          THEN /\ hist' = [v.h EXCEPT ![at].addr = t, ![at].frag = "", ![at].shows = t]
               /\ url' = [v.u EXCEPT ![v.c] = t]
               /\ cur' = v.c
               /\ UNCHANGED at
          ELSE Push(v, t, "", t)
    /\ screen' = t
    /\ last' = [kind |-> "link", fetched |-> t, landed |-> ""]

\* The browser is on entry i of h, and the router hears its popstate: it meets the entry. On the
\* page's own entry nothing moves; else the page stays when the address is the one it read for the
\* page on screen and the page on screen is the one the entry showed or the one its address names
\* (with address_compare, by the address alone), and the page at its address goes in otherwise.
Land(h, i, kind) ==
    LET v == Meet([h |-> h, u |-> url, c |-> cur], i)
        e == v.h[i].e
        a == h[i].addr
        same == a = url[cur] /\ (screen \in {h[i].shows, a} \/ Bug("address_compare"))
    IN /\ at' = i
       /\ IF e = cur
          THEN /\ hist' = v.h
               /\ url' = v.u
               /\ UNCHANGED <<screen, cur>>
               /\ last' = [kind |-> kind, fetched |-> "", landed |-> "own"]
          ELSE IF same
          THEN /\ hist' = v.h
               /\ url' = [v.u EXCEPT ![e] = a]
               /\ cur' = IF Bug("pop_keeps_entry") THEN cur ELSE e
               /\ UNCHANGED screen
               /\ last' = [kind |-> kind, fetched |-> "", landed |-> "kept"]
          ELSE /\ hist' = [v.h EXCEPT ![i].shows = a]
               /\ url' = [v.u EXCEPT ![e] = a]
               /\ cur' = e
               /\ screen' = a
               /\ last' = [kind |-> kind, fetched |-> a, landed |-> "loaded"]

\* The visitor clicks a link to a fragment of the address bar's page, one it does not have yet:
\* "missing" no element has (the router writes the entry), "there" an element has (the browser
\* writes it, its state none, and the router hears its popstate: as a Back or Forward onto it).
Fragment(f) ==
    /\ Step
    /\ hist[at].frag # f
    /\ IF f = "missing"
       THEN /\ Push(Read(View), hist[at].addr, f, screen)
            /\ UNCHANGED screen
            /\ last' = [kind |-> f, fetched |-> "", landed |-> ""]
       ELSE LET h == Append(SubSeq(hist, 1, at), Entry(hist[at].addr, f, 0, FALSE, "none", screen))
            IN Land(h, at + 1, f)

Back ==
    /\ Step
    /\ at > 1
    /\ Land(hist, at - 1, "back")

Forward ==
    /\ Step
    /\ at < Len(hist)
    /\ Land(hist, at + 1, "forward")

\* The app writes over the entry the browser is on, at page p, with a state of its own: the page on
\* screen is named p there.
AppReplace(p) ==
    /\ Step
    /\ hist' = [hist EXCEPT ![at].addr = p, ![at].frag = "", ![at].mark = FALSE,
                            ![at].app = "kept", ![at].shows = screen]
    /\ last' = [kind |-> "replace", fetched |-> "", landed |-> ""]
    /\ UNCHANGED <<at, screen, cur, url>>

App ==
    \/ \E t \in Pages : Link(t)
    \/ Fragment("missing")
    \/ Fragment("there")
    \/ Back
    \/ Forward
    \/ \E p \in Pages : AppReplace(p)

\* What is owed: nothing. Every step is the visitor's or the app's, and each navigation is walked
\* whole.
Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

ShowsItsAddress ==
    last.kind \in {"back", "forward", "there"} =>
        P!ShowsItsAddress(screen, hist[at].shows, hist[at].addr)
OnItsEntry == P!OnItsEntry(hist[at].mark, hist[at].e = cur)
KeepsAppState == \A i \in DOMAIN hist : P!KeepsAppState(hist[i].app = "lost")
====

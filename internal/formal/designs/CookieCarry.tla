---- MODULE CookieCarry ----
\* The cookies one request sets, and the answer a route table served from the hook sends
\* (packages/core/src/server/cookie-carry.ts: CookieCarry.start, served, send; packages/router/
\* src/router.ts: `handle`, which sends its answer through the carry), with the state a vary owner
\* persists at the answer (packages/core/src/hooks.ts: owned(), which calls each owner's `persist`
\* once as it builds the answer's headers, on every answer path; `app.lateState`).
\*
\* One request, to `/p.html`. The handle starts recording as it comes in. The app writes cookies
\* (each its own step): with `cookies.set` (from a hook, a load, an action, a late region), or
\* through `event.fetch` to a sub-request whose answer sets one, an answer the app gave in process
\* (`served` marks it) or one anyone else gave (a proxy, a third party). A cookie has a name and a
\* path, written as `/`, as `/p.html`, or left to resolve against the request (`''` for a set, no
\* `Path` for a sub-request at `/p.html/sub`), which resolves to `/p.html`, and a domain: none (the
\* request's host alone) or, for a cookie at `/`, `example.com`. An answer leaves (the table
\* answers: `send`): the first carries a line for each cookie recorded, keyed by its domain, name
\* and resolved path, the last write winning, and one for its data file when its path ends in
\* `.html`; a later one carries none. A write of the request's own after the first answer is
\* refused with `cookie_after_answer` (a set throws, a fetch rejects); a sub-request anyone else
\* answered is never the request's. An answer is the route table's or the page store's hit. An
\* owner's state changes (the app's step: a read decides a sticky flag, or a later one changes it):
\* the first answer asks the owner to `persist` once and carries a line for its state; a change
\* after that cannot be sent, and the owner tells core, which says `state_after_answer`.
\*
\* Not modelled: a domain on a cookie at any other path (a domain is keyed apart from the path, so
\* one form shows it), what a line serializes past its name, path and value (Kit's own `serialize`
\* does it), a fall-through to Kit's `resolve` (Kit sends the cookies then, and the carry sends
\* nothing), and the dev check of cookies set before the handle (`cookie_set_before_handle`).
EXTENDS Prelude, Planted

CONSTANTS Names, MaxWrites, MaxStates

\* Where an answer comes from: the route table, or the page store's hit (no render, the same
\* answer path).
AnswerPaths == {"router", "hit"}

\* How a write gives its path, and where each comes from.
Forms == {"root", "page", "here"}
Sources == {"set", "served", "foreign"}
Domains == {"host", "example.com"}

\* The domains a write in form f is given: one at `/` names either, every other is the host's (a
\* domain is keyed apart from the path, so one form shows it, and the others stay small).
DomainsOf(f) == IF f = "root" THEN Domains ELSE {"host"}

\* The path a form resolves to on `/p.html`, and the data file of a path ending in `.html`.
Path(f) == IF f = "root" THEN "/" ELSE "/p.html"
Html == "/p.html"
DataFile == "/p.html__data.json"
Paths == {"/", Html}

\* made: every write the app made, in order, its value its place: its name, domain, resolved path,
\* whether it is the request's own and whether the first answer had left. rec: the writes the carry
\* recorded, with the form each was written in. answers: how many answers left. lines: the cookie
\* lines the first answer carried; later: those a later one carried. last: the last step: a write's
\* name, form, domain and source, and whether it was refused, or an answer. owned: the
\* owner's state (0: none, then each change). calls: how many times the first answer asked the
\* owner to persist; plines: the state each persist line it carried holds. late: the owner's
\* changes after it persisted; said: whether `state_after_answer` was said.
VARIABLES made, rec, answers, lines, later, last, owned, calls, plines, late, said

vars == <<made, rec, answers, lines, later, last, owned, calls, plines, late, said>>

P == INSTANCE CookieCarryPromise

Init ==
    /\ made = <<>>
    /\ rec = <<>>
    /\ answers = 0
    /\ lines = {}
    /\ later = {}
    /\ last = [kind |-> "none"]
    /\ owned = 0
    /\ calls = 0
    /\ plines = <<>>
    /\ late = 0
    /\ said = FALSE

\* What the carry keys a recorded write by.
Key(w) ==
    IF Bug("by_name_alone") THEN <<w.n>>
    ELSE IF Bug("raw_path") THEN <<w.n, w.d, w.f>>
    ELSE IF Bug("no_domain") THEN <<w.n, w.path>>
    ELSE <<w.n, w.d, w.path>>

\* The recorded writes an answer carries: each the last of its key.
Winners ==
    {i \in DOMAIN rec :
        \/ Bug("every_write")
        \/ /\ Bug("first_wins")
           /\ ~\E j \in DOMAIN rec : j < i /\ Key(rec[j]) = Key(rec[i])
        \/ /\ ~Bug("first_wins")
           /\ ~\E j \in DOMAIN rec : j > i /\ Key(rec[j]) = Key(rec[i])}

\* The lines for the recorded writes `ws`: each one's, and its data file's when its path is `Html`.
LinesOf(ws) ==
    {[n |-> rec[i].n, d |-> rec[i].d, p |-> rec[i].path, v |-> rec[i].v] : i \in ws}
    \cup {[n |-> rec[i].n, d |-> rec[i].d, p |-> DataFile, v |-> rec[i].v] :
            i \in {j \in ws : rec[j].path = Html /\ ~Bug("no_twin")}}

\* The app writes cookie n, in form f, for domain d, from source s.
Write(n, f, d, s) ==
    /\ Len(made) < MaxWrites
    /\ LET own == s # "foreign"
           after == answers > 0
           dropped == \/ Bug("late_subrequest_dropped") /\ s = "served"
                      \/ Bug("set_after_dropped") /\ s = "set"
           refused == own /\ after /\ ~dropped
           kept == \/ own /\ ~after /\ ~(Bug("subrequest_ignored") /\ s = "served")
                   \/ Bug("any_subrequest") /\ s = "foreign" /\ ~after
           v == Len(made) + 1 IN
       /\ made' = Append(made, [n |-> n, d |-> d, path |-> Path(f), own |-> own, after |-> after])
       /\ rec' = IF kept
                  THEN Append(rec, [n |-> n, d |-> d, f |-> f, path |-> Path(f), v |-> v])
                  ELSE rec
       /\ last' = [kind |-> "write", n |-> n, f |-> f, d |-> d, s |-> s, refused |-> refused,
                   own |-> own, after |-> after]
    /\ UNCHANGED <<answers, lines, later, owned, calls, plines, late, said>>

\* The persist calls of the first answer on path h: one, on every path.
Calls(h) ==
    IF h = "hit" /\ Bug("hit_skips_persist") THEN 0
    ELSE IF Bug("persist_twice") THEN 2
    ELSE 1

\* An answer leaves through the carry, from path h.
Answer(h) ==
    /\ answers < 2
    /\ answers' = answers + 1
    /\ IF answers = 0
       THEN /\ lines' = LinesOf(Winners)
            /\ calls' = Calls(h)
            /\ plines' = IF owned > 0 THEN [k \in 1..Calls(h) |-> owned] ELSE <<>>
            /\ UNCHANGED later
       ELSE /\ later' = IF Bug("every_answer") THEN LinesOf(Winners) ELSE {}
            /\ UNCHANGED <<lines, calls, plines>>
    /\ last' = [kind |-> "answer"]
    /\ UNCHANGED <<made, rec, owned, late, said>>

\* The owner's state changes; after the first answer persisted, it tells core.
Change ==
    /\ owned < MaxStates
    /\ owned' = owned + 1
    /\ IF answers > 0
       THEN /\ late' = late + 1
            /\ said' = (said \/ ~Bug("state_dropped_silently"))
       ELSE UNCHANGED <<late, said>>
    /\ last' = [kind |-> "change"]
    /\ UNCHANGED <<made, rec, answers, lines, later, calls, plines>>

App ==
    \/ \E n \in Names, f \in Forms, s \in Sources : \E d \in DomainsOf(f) : Write(n, f, d, s)
    \/ \E h \in AnswerPaths : Answer(h)
    \/ Change

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* The writes of the request's own before the first answer, of cookie n for domain d at path p.
OwnBefore(n, d, p) ==
    {i \in DOMAIN made :
        made[i].own /\ ~made[i].after /\ made[i].n = n /\ made[i].d = d /\ made[i].path = p}
Max(s) == CHOOSE x \in s : \A y \in s : y <= x

EachOnce ==
    answers > 0 =>
        \A n \in Names, d \in Domains, p \in Paths :
            P!EachOnce(Cardinality({l \in lines : l.n = n /\ l.d = d /\ l.p = p}),
                       OwnBefore(n, d, p) # {})
LastWins ==
    \A l \in lines : l.p # DataFile => P!LastWins(l.v, Max(OwnBefore(l.n, l.d, l.p) \cup {0}))
OwnOnly == \A l \in lines : P!OwnOnly(made[l.v].own, ~made[l.v].after)
HtmlTwin ==
    \A l \in lines :
        l.p # DataFile =>
            P!HtmlTwin(Cardinality({t \in lines :
                                        t.p = DataFile /\ t.n = l.n /\ t.d = l.d /\ t.v = l.v}),
                       l.p = Html)
FirstCarries == P!FirstCarries(Cardinality(later))
RefusedAfter == last.kind = "write" => P!RefusedAfter(last.refused, last.own, last.after)
\* The state the first answer persisted is the owner's as it left: no change came between.
PersistOnce ==
    answers > 0 =>
        P!PersistOnce(calls, Len(plines), IF owned - late > 0 THEN 1 ELSE 0)
StateAfterAnswerSaid == P!StateAfterAnswerSaid(late > 0, said)
====

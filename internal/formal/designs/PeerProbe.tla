---- MODULE PeerProbe ----
\* The peer probe (packages/federation/src/peer-probe.ts: probe_peer, behind `probePeer` in
\* tools.ts). A call checks the caller's signal (aborted already: it rejects at once and asks
\* nothing), then sends two GETs at once, the page endpoint's and the catalog's, under one scope
\* that holds the timeout's timer and a listener on the caller's signal, both aborting the GETs'
\* own controller. Each GET answers a status (a redirect is not followed: its 3xx is the answer),
\* drops (no answer: read as none), or hangs until something aborts it. Once both are back, a
\* catalog answered 200 has its body read, which is a catalog, JSON that is not one, not JSON, a body
\* cut off partway, or hangs. The time running out aborts whatever is out, which reads as none; the
\* caller's signal aborting rejects with its reason. Whatever ends the probe closes its scope.
\*
\* Not modelled: a fetch that throws anything but a dropped connection or an abort (a replaced
\* `fetch`), an answer that reaches another origin than the one asked (read as none, as a drop is),
\* the page body's cancel (it settles in the same run of microtasks), a timeout that is not a
\* number (refused before anything is sent), and the catalog's shape past "a catalog or not" (the
\* catalog_of tests).
EXTENDS Prelude, Planted

VARIABLES called, aborted, first, wire, get, asks, body, timer, listening, settled, pages, catalog

vars == <<called, aborted, first, wire, get, asks, body, timer, listening, settled, pages, catalog>>

P == INSTANCE PeerProbePromise

Gets == {"page", "catalog"}

\* What a GET may answer: 401, 200, 404, a redirect, a server error.
Statuses == {"s401", "s200", "s404", "s302", "s500"}

\* What a catalog's body may be: a catalog, JSON that is not one, not JSON, cut off partway.
Bodies == {"catalog", "other", "notjson", "cut"}

\* called: the probe was called. aborted: the caller's signal aborted; first: it aborted before the
\* probe settled. wire: what the peer did with each GET ("none" before it is sent, "out", "hung", a
\* status, or "null" for a dropped connection). get: each GET's answer as the probe read it ("none" before it is sent, "out", "hung", a status, or
\* "null" for none). asks: how many times each was sent. body: the catalog's body read. timer: the
\* timeout's timer. listening: a listener is on the caller's signal. settled: "no", "answer",
\* "abort" (rejected with the signal's reason) or "error" (rejected with anything else). pages and
\* catalog: what the answer says.
Init ==
    /\ called = FALSE
    /\ aborted = FALSE
    /\ first = FALSE
    /\ wire = [g \in Gets |-> "none"]
    /\ get = [g \in Gets |-> "none"]
    /\ asks = [g \in Gets |-> 0]
    /\ body = "none"
    /\ timer = "none"
    /\ listening = FALSE
    /\ settled = "no"
    /\ pages = "none"
    /\ catalog = "none"

Out(g) == get[g] \in {"out", "hung"}
BodyOut == body \in {"out", "hung"}
Held == timer = "set" \/ listening \/ BodyOut \/ \E g \in Gets : Out(g)

\* The probe's scope closes: its timer is let go (`t`: "cleared", or "fired" when the timer itself
\* ended it) and its listener taken off the caller's signal.
Close(t) ==
    /\ timer' = IF Bug("keeps_timer") THEN timer ELSE t
    /\ listening' = IF Bug("keeps_listener") THEN listening ELSE FALSE

\* The probe answers.
Answer(pg, cat, t) ==
    /\ settled' = "answer"
    /\ pages' = P!PagesOf(pg)
    /\ catalog' = cat
    /\ Close(t)

\* The probe rejects (`how`: "abort" or "error").
Reject(how, t) ==
    /\ settled' = how
    /\ Close(t)
    /\ UNCHANGED <<pages, catalog>>

\* Both GETs are back, `now` their answers: a catalog answered 200 has its body read (with
\* reads_any_status, any catalog answer that is not none), else the probe answers.
BothBack(now) ==
    IF now["catalog"] = "s200" \/ (Bug("reads_any_status") /\ now["catalog"] \in Statuses)
    THEN body' = "out" /\ UNCHANGED <<settled, pages, catalog, timer, listening>>
    ELSE Answer(now["page"], "null", "cleared") /\ UNCHANGED body

\* The app calls the probe.
Probe ==
    /\ ~called
    /\ called' = TRUE
    /\ IF aborted
       THEN /\ settled' = "abort"
            /\ UNCHANGED <<wire, get, asks, timer, listening>>
       ELSE /\ wire' = [g \in Gets |-> "out"]
            /\ get' = [g \in Gets |-> "out"]
            /\ asks' = [g \in Gets |-> 1]
            /\ timer' = IF Bug("no_timer") THEN "none" ELSE "set"
            /\ listening' = TRUE
            /\ UNCHANGED settled
    /\ UNCHANGED <<aborted, first, body, pages, catalog>>

\* The caller's signal aborts: what is out is aborted, and a probe not settled rejects with its
\* reason (with abort_unreachable, it reads what was out as none and answers).
Abort ==
    /\ ~aborted
    /\ aborted' = TRUE
    /\ first' = (settled = "no")
    /\ IF listening /\ settled = "no"
       THEN IF Bug("abort_unreachable")
            THEN LET now == [g \in Gets |-> IF Out(g) THEN "null" ELSE get[g]] IN
                 /\ get' = now
                 /\ IF body = "none"
                    THEN BothBack(now)
                    ELSE body' = "cut" /\ Answer(now["page"], "null", "cleared")
                 /\ UNCHANGED asks
            ELSE /\ get' = [g \in Gets |-> IF Out(g) THEN "null" ELSE get[g]]
                 /\ body' = IF BodyOut THEN "cut" ELSE body
                 /\ Reject("abort", "cleared")
                 /\ UNCHANGED asks
       ELSE UNCHANGED <<get, asks, body, timer, listening, settled, pages, catalog>>
    /\ UNCHANGED <<called, wire>>

App == Probe \/ Abort

\* GET g answers status st. A redirect is its own answer (with follows_redirect, its target is
\* asked: the GET goes out again).
Answers(g, st) ==
    /\ get[g] = "out"
    /\ IF Bug("follows_redirect") /\ st = "s302"
       THEN /\ asks' = [asks EXCEPT ![g] = IF @ < 2 THEN @ + 1 ELSE @]
            /\ UNCHANGED <<wire, get, body, timer, listening, settled, pages, catalog>>
       ELSE LET now == [get EXCEPT ![g] = IF Bug("redirect_none") /\ st = "s302" THEN "null"
                                          ELSE st] IN
            /\ wire' = [wire EXCEPT ![g] = st]
            /\ get' = now
            /\ IF \E h \in Gets : now[h] \in {"out", "hung"}
               THEN UNCHANGED <<body, timer, listening, settled, pages, catalog>>
               ELSE BothBack(now)
            /\ UNCHANGED asks
    /\ UNCHANGED <<called, aborted, first>>

\* GET g gets no answer (the connection drops): it reads as none.
Drops(g) ==
    /\ get[g] = "out"
    /\ wire' = [wire EXCEPT ![g] = "null"]
    /\ LET now == [get EXCEPT ![g] = "null"] IN
       /\ get' = now
       /\ IF \E h \in Gets : now[h] \in {"out", "hung"}
          THEN UNCHANGED <<body, timer, listening, settled, pages, catalog>>
          ELSE BothBack(now)
    /\ UNCHANGED <<called, aborted, first, asks>>

\* GET g never answers: only an abort ends it.
Hangs(g) ==
    /\ get[g] = "out"
    /\ wire' = [wire EXCEPT ![g] = "hung"]
    /\ get' = [get EXCEPT ![g] = "hung"]
    /\ UNCHANGED <<called, aborted, first, asks, body, timer, listening, settled, pages, catalog>>

\* The catalog's body is read, as b: the probe answers (a body cut off partway reads as none; with
\* cut_rejects, the probe rejects with the dropped connection's error).
BodyReads(b) ==
    /\ body = "out"
    /\ body' = b
    /\ IF b = "cut" /\ Bug("cut_rejects")
       THEN Reject("error", "cleared")
       ELSE Answer(get["page"], IF b = "catalog" THEN "listed" ELSE "null", "cleared")
    /\ UNCHANGED <<called, aborted, first, wire, get, asks>>

\* The catalog's body never ends: only an abort ends it.
BodyHangs ==
    /\ body = "out"
    /\ body' = "hung"
    /\ UNCHANGED <<called, aborted, first, wire, get, asks, timer, listening, settled, pages, catalog>>

\* The time runs out: what is out is aborted and reads as none, and the probe answers (with
\* body_untimed, the body read is not aborted; with timeout_spares_gets, the GETs out are not;
\* with timeout_rejects, the probe rejects as if
\* the caller aborted).
Fires ==
    /\ timer = "set"
    /\ IF settled # "no"
       THEN timer' = "fired" /\ UNCHANGED <<get, body, listening, settled, pages, catalog>>
       ELSE LET now == [g \in Gets |-> IF Out(g) THEN "null" ELSE get[g]] IN
            /\ get' = IF Bug("timeout_spares_gets") THEN get ELSE now
            /\ IF Bug("timeout_spares_gets") /\ \E g \in Gets : Out(g)
               THEN timer' = "fired" /\ UNCHANGED <<body, listening, settled, pages, catalog>>
               ELSE IF Bug("timeout_rejects")
               THEN /\ body' = IF BodyOut THEN "cut" ELSE body
                    /\ Reject("abort", "fired")
               ELSE IF BodyOut /\ Bug("body_untimed")
               THEN timer' = "fired" /\ UNCHANGED <<body, listening, settled, pages, catalog>>
               ELSE IF BodyOut \/ now["catalog"] = "s200"
               THEN body' = "cut" /\ Answer(now["page"], "null", "fired")
               ELSE Answer(now["page"], "null", "fired") /\ UNCHANGED body
    /\ UNCHANGED <<called, aborted, first, wire, asks>>

\* What is owed: the probe, once called, ends (each GET comes back or hangs, the body read ends or
\* hangs), and its timer fires while it is set.
Owers == {"probe", "timer"}
Busy(o) == IF o = "probe" THEN P!Running(called, settled) ELSE timer = "set"
OwedBy(o) ==
    IF o = "probe"
    THEN \/ \E g \in Gets :
            \/ \E st \in Statuses : Answers(g, st)
            \/ Drops(g)
            \/ Hangs(g)
         \/ \E b \in Bodies : BodyReads(b)
         \/ BodyHangs
    ELSE Fires

AskedOnce == \A g \in Gets : P!AskedOnce(asks[g])
PagesRead == P!PagesRead(settled = "answer", pages, wire["page"])
CatalogRead == P!CatalogRead(settled = "answer", catalog, wire["catalog"], body)
InTime == P!InTime(timer = "fired", settled = "no" /\ (BodyOut \/ \E g \in Gets : Out(g)))
AbortRejects == P!AbortRejects(first, settled)
AnswersUnlessAborted == P!AnswersUnlessAborted(first, settled)
Released == P!Released(settled, Held)
Settles == P!Running(called, settled) ~> P!Ended(called, settled)
====

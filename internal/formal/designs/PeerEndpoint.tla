---- MODULE PeerEndpoint ----
\* A hole of this app's that forwards to one of a peer's own region endpoints (a server island or a
\* lake inside the peer's fragment): packages/federation/src/serve.ts serve_hole (kind "endpoint")
\* over peer.ts PeerHandle.endpoint. The browser asks the hole; the app asks the peer's URL on its
\* first origin, each ask with its own timeout and the request's signal. An origin answers 200 (its
\* body is then read: whole, or cut off partway), 204, 403 with its URL expired (asked again once,
\* renewed), another status under 500, a redirect, 500 or above, or nothing (no answer, or its time
\* ran out). No answer, 500 or above, or a body cut off moves on to the next origin; the last one's
\* failure fails the hole. A 200 read whole is the region's HTML, a 204 keeps the fallback, anything
\* else fails the hole (a 502: the fallback stands, the runtime asks again). The visitor may leave at
\* any time: the request's signal aborts what is out. An answer the hole does not read is let go.
\*
\* Not modelled: the hole's capability (core's; RegionHole and PageRetry), a target off the peer's
\* origins (refused before anything is asked), the rewrite of the HTML read (peer-endpoints tests),
\* and the timeout's length (the rig holds each ask to the peer's 5 s).
EXTENDS Prelude, Planted

CONSTANTS Origins

VARIABLES asked, left, at, try, asks, expired, ended, loose, result

vars == <<asked, left, at, try, asks, expired, ended, loose, result>>

P == INSTANCE PeerEndpointPromise

Os == 1..Origins

\* The origin after o, or 0 past the last.
NextOf(o) == IF o < Origins THEN o + 1 ELSE 0

\* What an origin may answer an ask with: 200, 204, 403 expired, 404, a redirect, 500, nothing.
Answers == {"s200", "s204", "s403x", "s404", "s302", "s500", "none"}

\* asked: the browser asked the hole. left: the visitor left. at: the origin asked now (0 before
\* any). try: "none", "out" (an ask is out), "renew" (the renewal is out), "reading" (a 200's body is
\* read), "done". asks: how many times each origin was asked. expired: each origin answered that the
\* URL expired. ended: how each origin's ask ended ("-" while not ended). loose: answers neither read
\* nor let go. result: the hole's answer ("none" before it answers).
Init ==
    /\ asked = FALSE
    /\ left = FALSE
    /\ at = 0
    /\ try = "none"
    /\ asks = [o \in Os |-> 0]
    /\ expired = [o \in Os |-> FALSE]
    /\ ended = [o \in Os |-> "-"]
    /\ loose = 0
    /\ result = "none"

\* The browser asks the hole: the first origin is asked.
Ask ==
    /\ ~asked
    /\ asked' = TRUE
    /\ at' = 1
    /\ try' = "out"
    /\ asks' = [asks EXCEPT ![1] = 1]
    /\ UNCHANGED <<left, expired, ended, loose, result>>

\* The visitor leaves: what is out is aborted, and the hole fails (nobody hears it).
Leave ==
    /\ asked /\ ~left
    /\ left' = TRUE
    /\ IF try \in {"out", "renew", "reading"} /\ ~Bug("outlives_request")
       THEN /\ try' = "done"
            /\ ended' = [ended EXCEPT ![at] = "left"]
            /\ result' = IF try = "reading" /\ Bug("cut_throws") THEN "thrown" ELSE "failed"
       ELSE UNCHANGED <<try, ended, result>>
    /\ UNCHANGED <<asked, at, asks, expired, loose>>

App == Ask \/ Leave

\* Origin `at` ended as `how`, moving on: the next origin is asked, or, past the last, the hole fails.
MoveOn(how) ==
    /\ ended' = [ended EXCEPT ![at] = how]
    /\ IF NextOf(at) # 0 /\ ~(Bug("stops_on_500") /\ how = "s500")
       THEN /\ at' = NextOf(at)
            /\ try' = "out"
            /\ asks' = [asks EXCEPT ![NextOf(at)] = 1]
            /\ UNCHANGED result
       ELSE /\ try' = "done"
            /\ result' = "failed"
            /\ UNCHANGED <<at, asks>>

\* Origin `at` ended as `how`, and that is the hole's answer.
Ends(how) ==
    /\ ended' = [ended EXCEPT ![at] = how]
    /\ try' = "done"
    /\ result' = IF Bug("keep_fails") /\ how = "s204" THEN "failed" ELSE P!AnswerOf(how)
    /\ UNCHANGED <<at, asks>>

\* An answer the hole does not read is let go (with bodies_left, it is left as it came; counted up
\* to 4, the most one hole asks past its reads, so a renewal that goes round for ever stays finite).
LetGo == loose' = IF Bug("bodies_left") /\ loose < 4 THEN loose + 1 ELSE loose

\* The ask out answers `a` (with renews_forever, a renewal answered expired again goes back to
\* asking the URL as it came, and so round for ever).
Answer(a) ==
    /\ try \in {"out", "renew"}
    /\ CASE a = "s200" ->
              /\ try' = "reading"
              /\ UNCHANGED <<at, asks, ended, result, loose>>
         [] a = "s403x" /\ try = "renew" /\ Bug("renews_forever") ->
              /\ try' = "out"
              /\ asks' = [asks EXCEPT ![at] = 1]
              /\ LetGo
              /\ UNCHANGED <<at, ended, result>>
         [] a = "s403x" /\ (try = "out" \/ (Bug("renews_twice") /\ asks[at] = 2)) ->
              /\ try' = "renew"
              /\ asks' = [asks EXCEPT ![at] = @ + 1]
              /\ LetGo
              /\ UNCHANGED <<at, ended, result>>
         [] a = "s500" -> MoveOn("s500") /\ LetGo
         [] a = "none" -> MoveOn("none") /\ UNCHANGED loose
         [] a = "s302" -> Ends("s302") /\ UNCHANGED loose
         [] a = "s204" -> Ends("s204") /\ UNCHANGED loose
         [] OTHER -> Ends(IF a = "s403x" THEN "s403" ELSE a) /\ LetGo
    /\ expired' = IF a = "s403x" THEN [expired EXCEPT ![at] = TRUE] ELSE expired
    /\ UNCHANGED <<asked, left>>

\* The 200's body is read whole, or cut off partway (no answer: the next origin is asked; with
\* cut_throws, the error escapes the hole, which answers the platform's 500).
BodyEnds(whole) ==
    /\ try = "reading"
    /\ IF whole
       THEN Ends("whole") /\ UNCHANGED loose
       ELSE IF Bug("cut_throws")
       THEN /\ ended' = [ended EXCEPT ![at] = "cut"]
            /\ try' = "done"
            /\ result' = "thrown"
            /\ UNCHANGED <<at, asks, loose>>
       ELSE MoveOn("cut") /\ UNCHANGED loose
    /\ UNCHANGED <<asked, left, expired>>

\* What is owed: the hole, once asked, answers.
Owers == {"hole"}
Busy(o) == P!Asked(asked, result) \/ try \in {"out", "renew", "reading"}
OwedBy(o) ==
    \/ \E a \in Answers : Answer(a)
    \/ \E whole \in BOOLEAN : BodyEnds(whole)

RenewedOnce == \A o \in Os : P!RenewedOnce(asks[o], expired[o])
FailsOver ==
    \A o \in Os : P!FailsOver(ended[o], NextOf(o) # 0, NextOf(o) # 0 /\ asks[NextOf(o)] > 0)
AnswersAsSaid == P!AnswersAsSaid(result # "none" /\ ~left, result, IF at = 0 THEN "-" ELSE ended[at])
GoneWithRequest == P!GoneWithRequest(left, try \in {"out", "renew", "reading"})
Released == P!Released(result # "none", loose)
Settles == P!Asked(asked, result) ~> P!Answered(asked, result)
====

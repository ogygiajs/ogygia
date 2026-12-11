---- MODULE SignedHop ----
\* Signed calls between federated apps (packages/federation/src/wire.ts: sign_headers,
\* verify_signed_request and the replay memory, `nonces()` of packages/machine/src/nonces.ts;
\* packages/federation/src/hop.ts: peer_fetch).
\*
\* A caller signs calls (each its own step): with a key the receiver lists for the receiver's own
\* audience, with a key it does not list, or for another app's audience; on a clock in step with the
\* receiver's, or ahead of it past the window. Each call carries one nonce, in an `x-og-cap` token
\* and in the older `x-og-ts`, `x-og-n` and `x-og-sig` headers. A signed call is delivered (sent, or
\* captured and sent again) with both, with only its token, or with only its older headers, each as
\* signed or with the first signature it carries changed (the token's, when it has one). Time passes
\* a tick at a time; `Skew` ticks is the window either side of the receiver's clock. The receiver
\* checks the token alone when there is one, else the older headers; a good call is taken into the
\* replay memory, which first lets go of every call past its window: one already there is refused, a
\* new one is refused while `Max` calls are held (said with `federation_replay_full`, once until a
\* call is taken again), and any other is taken, kept until its window ends. Apart from it, the app
\* sends a signed request to a peer, which answers with its document or with a redirect elsewhere.
\*
\* Not modelled: a delivery to another instance of the app (the memory is per process; audience
\* binding holds there), the calm mark below which a taken call ends the warning's streak (the
\* rig's memory is far below it), a signed field other than the signature changed (it fails the
\* signature as a changed signature does), the nonce's own shape, claims that do not parse, several
\* public keys of one peer, and an answer a replaced `fetch` brought back from elsewhere.
EXTENDS Prelude, Planted

CONSTANTS MaxCalls, MaxSends, Max, Skew, MaxTime, MaxHops

\* Who signed a call: a listed key for this app, an unlisted key, or a listed key for another app.
Signers == {"good", "unlisted", "other"}
Forms == {"both", "cap", "older"}
Tampers == {"none", "sig"}
Answers == {"doc", "redirect"}

\* How far ahead of the receiver's clock a caller signs: in step, or past the window.
Aheads == {0, Skew + 1}

\* now: the receiver's clock. calls: the calls signed, in order, each its signing time and signer.
\* mem: the replay memory, each entry a call, the record it is kept in and the tick its window ends.
\* oks: how many deliveries of each call were accepted. told: the full memory has been said and no
\* call taken since. sends, hops: deliveries and requests so far. reached: who the signed request
\* reached. last: the last step.
VARIABLES now, calls, mem, oks, told, sends, hops, reached, last

vars == <<now, calls, mem, oks, told, sends, hops, reached, last>>

P == INSTANCE SignedHopPromise

Init ==
    /\ now = 0
    /\ calls = <<>>
    /\ mem = {}
    /\ oks = [c \in 1..MaxCalls |-> 0]
    /\ told = FALSE
    /\ sends = 0
    /\ hops = 0
    /\ reached = {}
    /\ last = [kind |-> "none"]

\* How far apart two ticks are.
Dist(a, b) == IF a >= b THEN a - b ELSE b - a

\* Time passes a tick.
Tick ==
    /\ now < MaxTime
    /\ now' = now + 1
    /\ last' = [kind |-> "tick"]
    /\ UNCHANGED <<calls, mem, oks, told, sends, hops, reached>>

\* A caller signs a call as s, ahead of the receiver's clock by d.
Sign(s, d) ==
    /\ Len(calls) < MaxCalls
    /\ calls' = Append(calls, [ts |-> now + d, by |-> s])
    /\ last' = [kind |-> "sign"]
    /\ UNCHANGED <<now, mem, oks, told, sends, hops, reached>>

\* The replay record a delivery in form f is kept in: one for both forms.
Record(f) == IF Bug("per_form") /\ f = "older" THEN "older" ELSE "one"

\* Call c is delivered in form f with tamper t.
Send(c, f, t) ==
    /\ sends < MaxSends
    /\ c <= Len(calls)
    /\ LET k == calls[c]
           fresh == Dist(now, k.ts) <= (IF Bug("window_wider") THEN Skew + 1 ELSE Skew)
           signed == k.by # "unlisted" \/ Bug("any_key")
           aimed == k.by # "other" \/ Bug("any_audience")
           intact == t = "none" \/ (Bug("older_saves") /\ f = "both")
           good == fresh /\ signed /\ aimed /\ intact
           live == IF Bug("never_expires") THEN mem ELSE {e \in mem : e.until > now}
           rec == Record(f)
           mine == {e \in live : e.rec = rec}
           seen == ~Bug("no_memory") /\ \E e \in mine : e.c = c
           full == Cardinality(mine) >= Max
           oldest == CHOOSE e \in mine : \A o \in mine : e.until <= o.until
           entry == [c |-> c, rec |-> rec, until |-> k.ts + Skew + 1]
           verdict == IF ~good THEN "bad"
                      ELSE IF seen THEN "seen"
                      ELSE IF full /\ ~Bug("evict_oldest") THEN "full"
                      ELSE "ok"
           said == verdict = "full" /\ ~told /\ ~Bug("full_quiet") IN
       /\ sends' = sends + 1
       /\ mem' = IF ~good THEN mem
                 ELSE IF verdict # "ok" \/ Bug("no_memory") THEN live
                 ELSE IF full THEN (live \ {oldest}) \cup {entry}
                 ELSE live \cup {entry}
       /\ oks' = IF verdict = "ok" THEN [oks EXCEPT ![c] = @ + 1] ELSE oks
       /\ told' = IF verdict = "ok" THEN FALSE ELSE told \/ said
       /\ last' = [kind |-> "send", c |-> c, f |-> f, t |-> t, verdict |-> verdict, said |-> said,
                   held |-> Cardinality({e \in mem : e.until > now}), took |-> oks[c]]
    /\ UNCHANGED <<now, calls, hops, reached>>

\* The app sends a signed request to a peer, which answers a.
Hop(a) ==
    /\ hops < MaxHops
    /\ hops' = hops + 1
    /\ reached' = reached \cup {"peer"}
                  \cup (IF a = "redirect" /\ Bug("follows") THEN {"elsewhere"} ELSE {})
    /\ last' = [kind |-> "hop", answer |-> a,
                failed |-> a = "redirect" /\ ~Bug("reads_redirect")]
    /\ UNCHANGED <<now, calls, mem, oks, told, sends>>

App ==
    \/ Tick
    \/ \E s \in Signers, d \in Aheads : Sign(s, d)
    \/ \E c \in 1..MaxCalls, f \in Forms, t \in Tampers : Send(c, f, t)
    \/ \E a \in Answers : Hop(a)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* Whether the last delivery was a good call: signed by a listed key for this app, as signed, fresh.
Good ==
    LET k == calls[last.c] IN
        k.by = "good" /\ last.t = "none" /\ Dist(now, k.ts) <= Skew

Authentic ==
    last.kind = "send" /\ last.verdict = "ok" =>
        LET k == calls[last.c] IN
            P!Authentic(k.by # "unlisted", k.by # "other", last.t = "none", Dist(now, k.ts) <= Skew)

OnceEach == \A c \in 1..MaxCalls : P!OnceEach(oks[c])

RefusedWhenFull ==
    last.kind = "send" =>
        P!RefusedWhenFull(last.verdict = "full", Good /\ last.took = 0, last.held, Max)

FullSaid == last.kind = "send" => P!FullSaid(last.verdict = "full", told)

OnlyThePeer == P!OnlyThePeer("elsewhere" \in reached)

RedirectFails == last.kind = "hop" => P!RedirectFails(last.failed, last.answer = "redirect")
====

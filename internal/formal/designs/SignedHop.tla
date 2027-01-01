---- MODULE SignedHop ----
\* Signed calls between federated apps (packages/federation/src/wire.ts: sign_headers,
\* verify_signed_request and the replay memory, `nonces()` of packages/machine/src/nonces.ts;
\* packages/federation/src/hop.ts: peer_fetch).
\*
\* The app's caller signs calls (each its own step) with a key the receiver lists, for the
\* receiver's own audience, on a clock in step with the receiver's or ahead of it past the window.
\* Each call carries one nonce, in an `x-og-cap` token and in the older `x-og-ts`, `x-og-n` and
\* `x-og-sig` headers. A signed call is delivered (sent, or captured and sent again) with both, with
\* only its token, or with only its older headers: as signed, with the first signature it carries
\* changed (the token's, when it has one), or with a field the signature covers changed (the
\* visitor's claims, the path or the method) and every signature kept. A call signed with a key the
\* receiver does not list, or for another app, is delivered fresh in any form. Time passes a tick
\* at a time; `Skew` ticks is the window either side of the receiver's clock. The receiver checks
\* the token alone when there is one, else the older headers; a good call is taken into the replay
\* memory, which first lets go of every call past its window: one already there is refused, a new
\* one is refused while `Max` calls are held (said with `federation_replay_full`, once until a call
\* is taken again), and any other is taken, kept until the window of its signed time ends. Apart
\* from it, the app sends a signed request to a peer, which answers with its document or with a
\* redirect elsewhere.
\*
\* The hop's claims (packages/federation/src/carry.ts): a visitor's request to the shell, which may
\* have read some of its flags before the mount, mounts the peer. The peer declares the varies it
\* reads: one a hop carries (`hop`), and one whose carrier does not cross a hop (`local`, an override
\* or a non-sticky assignment). Inside `app.unobserved()`, the shell recomputes each declared vary
\* through its owner and signs the values whose carrier crosses a hop into `claims.vary`; the
\* shell also read a vary the peer does not declare (`shell`).
\*
\* Not modelled: a delivery to another instance of the app with the same audience (the memory is
\* per process, so there the window alone bounds a replay: audience binding stops only a replay at
\* another app), the calm mark below which a taken call ends the warning's streak (the rig's memory
\* is far below it), a call by a key the receiver does not list or for another app that is stale or
\* changed (its key or audience refuses it alone), the nonce's own shape, claims that do not parse,
\* several public keys of one peer, and an answer a replaced `fetch` brought back from elsewhere.
EXTENDS Prelude, Planted

CONSTANTS MaxCalls, MaxSends, Max, Skew, MaxTime

\* Who signed a call the receiver must refuse for its key alone: an unlisted key, or a listed key
\* for another app.
Foreigners == {"unlisted", "other"}
Forms == {"both", "cap", "older"}
\* How a delivery differs from the call as signed: not at all, its first signature, or a field the
\* signature covers.
Tampers == {"none", "sig", "field"}
Answers == {"doc", "redirect"}

\* The visitors, and the varies: the peer declares `hop` and `local`, the shell alone reads `shell`.
Visitors == {"va", "vb"}
Declared == {"hop", "local"}
Varies == Declared \cup {"shell"}
\* Whether a vary's carrier crosses a hop.
Crosses(d) == d # "local"
\* The value the shell's owner recomputes for vary d of visitor w.
Value(w, d) == IF w = "va" THEN "control" ELSE "treat"

\* How far ahead of the receiver's clock a caller signs: in step, or past the window.
Aheads == {0, Skew + 1}

\* now: the receiver's clock. calls: the calls signed, in order, each its signing time.
\* mem: the replay memory, each entry a call, the record it is kept in and the tick its window ends.
\* oks: how many deliveries of each call were accepted. told: the full memory has been said and no
\* call taken since. sends: deliveries so far. last: the last step.
VARIABLES now, calls, mem, oks, told, sends, last

vars == <<now, calls, mem, oks, told, sends, last>>

P == INSTANCE SignedHopPromise

Init ==
    /\ now = 0
    /\ calls = <<>>
    /\ mem = {}
    /\ oks = [c \in 1..MaxCalls |-> 0]
    /\ told = FALSE
    /\ sends = 0
    /\ last = [kind |-> "none"]

\* How far apart two ticks are.
Dist(a, b) == IF a >= b THEN a - b ELSE b - a

\* Time passes a tick.
Tick ==
    /\ now < MaxTime
    /\ now' = now + 1
    /\ last' = [kind |-> "tick"]
    /\ UNCHANGED <<calls, mem, oks, told, sends>>

\* The caller signs a call, ahead of the receiver's clock by d.
Sign(d) ==
    /\ Len(calls) < MaxCalls
    /\ calls' = Append(calls, [ts |-> now + d])
    /\ last' = [kind |-> "sign"]
    /\ UNCHANGED <<now, mem, oks, told, sends>>

\* The replay record a delivery in form f is kept in: one for both forms.
Record(f) == IF Bug("per_form") /\ f = "older" THEN "older" ELSE "one"

\* Call c is delivered in form f with tamper t.
Send(c, f, t) ==
    /\ sends < MaxSends
    /\ c <= Len(calls)
    /\ LET k == calls[c]
           fresh == Dist(now, k.ts) <= (IF Bug("window_wider") THEN Skew + 1 ELSE Skew)
           intact == \/ t = "none"
                     \/ Bug("older_saves") /\ f = "both" /\ t = "sig"
                     \/ Bug("field_unsigned") /\ f = "older" /\ t = "field"
           good == fresh /\ intact
           expired == {e \in mem : e.until <= now}
           live == IF Bug("never_expires") THEN mem
                   ELSE IF Bug("pops_latest")
                   THEN {e \in mem : Cardinality({o \in mem : o.until > e.until}) >= Cardinality(expired)}
                   ELSE mem \ expired
           rec == Record(f)
           mine == {e \in live : e.rec = rec}
           seen == ~Bug("no_memory") /\ \E e \in mine : e.c = c
           full == Cardinality(mine) >= Max
           oldest == CHOOSE e \in mine : \A o \in mine : e.until <= o.until
           entry == [c |-> c, rec |-> rec,
                     until |-> (IF Bug("until_from_clock") THEN now ELSE k.ts) + Skew + 1]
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
    /\ UNCHANGED <<now, calls>>

\* Before anything else: steps that share nothing with the replay memory or the clock, so where
\* they are taken changes nothing else, and each is taken only first (its state is the initial one
\* but for `last`).
First == last.kind = "none"

\* A call signed by s is delivered in form f, fresh and as signed. It is refused for its key or its
\* audience alone, before the replay memory is read.
Foreign(s, f) ==
    /\ First
    /\ LET ok == IF s = "unlisted" THEN Bug("any_key") ELSE Bug("any_audience") IN
           last' = [kind |-> "foreign", by |-> s, f |-> f, verdict |-> IF ok THEN "ok" ELSE "bad"]
    /\ UNCHANGED <<now, calls, mem, oks, told, sends>>

\* The app sends a signed request to a peer, which answers a; `elsewhere`: the redirect's target
\* heard it. The request is visitor w's, whose shell read the varies `before` ahead of the mount;
\* `claims`: the varies signed and their values; `after`: the shell's read set once they are built.
Hop(a, w, before) ==
    /\ First
    /\ LET from == IF Bug("claims_by_timing") THEN before ELSE {d \in Declared : Crosses(d)} IN
       last' = [kind |-> "hop", answer |-> a,
                elsewhere |-> a = "redirect" /\ Bug("follows"),
                failed |-> a = "redirect" /\ ~Bug("reads_redirect"),
                who |-> w,
                claims |-> {<<d, Value(w, d)>> : d \in from},
                before |-> before,
                after |-> IF Bug("claims_observed") THEN before \cup Declared ELSE before]
    /\ UNCHANGED <<now, calls, mem, oks, told, sends>>

App ==
    \/ Tick
    \/ \E d \in Aheads : Sign(d)
    \/ \E c \in 1..MaxCalls, f \in Forms, t \in Tampers : Send(c, f, t)
    \/ \E s \in Foreigners, f \in Forms : Foreign(s, f)
    \/ \E a \in Answers, w \in Visitors, b \in SUBSET Varies : Hop(a, w, b)

Owers == {}
Busy(o) == FALSE
OwedBy(o) == FALSE

\* Whether the last delivery was a good call: as signed, and fresh.
Good == last.t = "none" /\ Dist(now, calls[last.c].ts) <= Skew

Authentic ==
    /\ last.kind = "send" /\ last.verdict = "ok" =>
           P!Authentic(TRUE, TRUE, last.t = "none", Dist(now, calls[last.c].ts) <= Skew)
    /\ last.kind = "foreign" /\ last.verdict = "ok" =>
           P!Authentic(last.by # "unlisted", last.by # "other", TRUE, TRUE)

OnceEach == \A c \in 1..MaxCalls : P!OnceEach(oks[c])

RefusedWhenFull ==
    last.kind = "send" =>
        P!RefusedWhenFull(last.verdict = "full", Good /\ last.took = 0, last.held, Max)

FullSaid == last.kind = "send" => P!FullSaid(last.verdict = "full", told)

OnlyThePeer == last.kind = "hop" => P!OnlyThePeer(last.elsewhere)

RedirectFails == last.kind = "hop" => P!RedirectFails(last.failed, last.answer = "redirect")

\* The hop's claims: the varies they name, against those the peer declares that a hop carries, and
\* whether each carries the visitor's own value.
ClaimsAreDeclared ==
    last.kind = "hop" =>
        P!ClaimsAreDeclared({c[1] : c \in last.claims}, {d \in Declared : Crosses(d)},
                            \A c \in last.claims : c[2] = Value(last.who, c[1]))

ClaimsUnobserved == last.kind = "hop" => P!ClaimsUnobserved(last.before, last.after)
====

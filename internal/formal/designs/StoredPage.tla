---- MODULE StoredPage ----
\* One stored page of postrender (packages/postrender/src/server.ts: `page` and `response`;
\* packages/postrender/src/registry.ts: the page's flight, `store_render`, its guards and
\* `store_hit`, the self-evict outbox, `self_evict` and `invalidate`), asked for by GETs while an
\* editor clears it or a form posts to it.
\*
\* A GET asks the store for the page. A copy that answers is served (a hit), unless it is DOUBTED:
\* its version is at or before the newest a guard doubts (`doubted`). A miss joins the page's render in
\* flight, or opens it and renders the page. A render that ends puts its page in the store and,
\* once the put answers, settles its flight: its joiners are served what it stored. A clear
\* (`invalidate(path)`) ends the render in flight at once (its flight goes stale and is dropped):
\* the requests that joined it are let go, and the first of them opens a new flight, which the
\* others join. Then the clear evicts the page from the store, and answers once the evict answers.
\* A stale render that has not put is sent to its visitor and stored nowhere. One whose put was out
\* takes its page back out (the self-evict outbox) once the put answers, and is sent to its visitor.
\* A post (a form action that succeeded on the page) changes what the page shows: like a clear it
\* ends the render in flight and evicts the page (the self-evict outbox), and its answer waits for
\* that evict, so the redirect's GET after it gets the new page (#283). The outbox gives that evict
\* up at its deadline while it is still out: the post answers then, and the evict may land later.
\* Until it lands, the store may hold the page from before the post, so from the give-up every
\* version before the post is doubted (#3200). A stale render's write, and its take-back, doubt its
\* own version and every older one while they are out. A version after a doubt came from a render
\* that started after it, so it is served: only the copies from before are held back. A GET while
\* a clear's or a post's evict is out, before it answers, may get either copy.
\*
\* The store answers each call in two steps: the call lands (a get reads, a put writes, an evict
\* deletes), then its answer comes back. Calls may land and answer in any order, because the store
\* contract (`PostrenderStore`) promises no order. So a get can read the stale write before its
\* take-back lands and come back after it answered, and a put can land before or after another. A
\* GET is held to the doubt when it sent its get and when it answers: with retract_checked_late
\* (#2920), only to the doubt when it answers. A render that ends while an evict of
\* its page is out (a clear's, or a take-back and the stale write before it) stores nothing: it is
\* sent to its visitor, and the requests that joined it render the page each for their own (a
\* flight that stored nothing). With put_during_evict (#2921), it puts at once, and that evict can
\* land after it and take the new render's page out, or the stale write land over it.
\*
\* Not modelled: refusals (a render that read something personal, a non-200, streamed promises:
\* no flight is stored, and Flights holds the joins), the build label and the TTL (another
\* build's copy, or one past its age, is a miss), hosts (one host's render is never another's),
\* clears by prefix or source (a prefix stales the flights it names, a source every flight: both
\* drop this page's flight as a path does), a clear and a post out at once (each is a guard of its
\* own), the edges' purges, the deploy check (DeployThaw), the store failing (said once per streak,
\* and a read is a miss: store-failed.test.ts), the outbox's retries before its deadline (Outbox), a
\* post's evict given up after it landed (the page is out then) or refused on every try, and a clear
\* the store refused (each doubts as a give-up does: store-guards.test.ts), a take-back refused on
\* every try and the TTL that ends a guard whose call never answers (TagIndex), a flight that settles
\* before its put answers (store-guards.test.ts), HEAD requests, 304s and stitched pages.
EXTENDS Prelude, Planted, Integers

CONSTANTS MaxReqs, MaxClears

Reqs == 1..MaxReqs
Versions == 0..MaxClears
None == -1

\* ph: each request ("idle", "get": its get out, "wait": joined a flight, "render": rendering,
\* "alone": rendering for itself after the flight it joined stored nothing, "put": its write out,
\* "evict": its take-back out, "done"). call: the store call of its phase ("none", "sent",
\* "landed"). snap: what its get read.
\* tainted: the newest version doubted when it sent its get (None: none). ep: the version its render renders (the
\* clears started when it opened its flight). stale: a clear ended its render's flight. on: the
\* request whose flight it joined. since: the clears answered when it came. got: the version it
\* was answered with (None: not yet). via: how ("none", "hit", "join", "stored", "fresh": its own
\* render, stored nowhere). fl: the request whose render is the page's flight (0: none). held: the
\* version the store keeps (None: nothing). epoch: clears and posts started; cleared: clears and
\* posts answered; cph: the clear's or the post's evict ("idle", "sent", "landed", "gone": the
\* outbox gave up a post's evict while it was out, and the post answered); ck: which ("clear",
\* "post"). kept: the version the last stored render stored.
VARIABLES ph, call, snap, tainted, ep, stale, on, since, got, via, fl, held, epoch, cleared, cph,
          ck, kept

vars == <<ph, call, snap, tainted, ep, stale, on, since, got, via, fl, held, epoch, cleared, cph,
          ck, kept>>

P == INSTANCE StoredPagePromise

Init ==
    /\ ph = [r \in Reqs |-> "idle"]
    /\ call = [r \in Reqs |-> "none"]
    /\ snap = [r \in Reqs |-> None]
    /\ tainted = [r \in Reqs |-> None]
    /\ ep = [r \in Reqs |-> 0]
    /\ stale = [r \in Reqs |-> FALSE]
    /\ on = [r \in Reqs |-> 0]
    /\ since = [r \in Reqs |-> 0]
    /\ got = [r \in Reqs |-> None]
    /\ via = [r \in Reqs |-> "none"]
    /\ fl = 0
    /\ held = None
    /\ epoch = 0
    /\ cleared = 0
    /\ cph = "idle"
    /\ ck = "clear"
    /\ kept = None

Min(S) == CHOOSE x \in S : \A y \in S : x <= y
Max(S) == CHOOSE x \in S : \A y \in S : x >= y

\* The stale renders whose write, or its take-back, is out.
StaleWrites == {r \in Reqs : ph[r] \in {"put", "evict"} /\ stale[r]}

\* The newest version a GET is not served (`doubted`; None: none): a stale render's out, and every
\* older one; every version before a post whose evict was given up while it was out (with
\* post_not_retracting, none).
Doubt ==
    LET d == {ep[r] : r \in StaleWrites}
             \cup (IF ck = "post" /\ cph = "gone" /\ ~Bug("post_not_retracting")
                   THEN {epoch - 1} ELSE {})
    IN IF d = {} THEN None ELSE Max(d)

\* An evict of the page is out: a clear's or a post's, or a stale render's take-back (its write
\* first).
Evicting == StaleWrites # {} \/ cph # "idle"

\* The requests in J ask for a flight again, in the order they joined, at version e, while the
\* page's flight is f: with none, the first opens it and renders, and the others join it. Request
\* d (0: none) is answered as they do.
Opener(J, f) == IF f = 0 THEN Min(J) ELSE 0
EnterAs(J, f, e, d) ==
    LET o == IF J = {} THEN 0 ELSE Opener(J, f)
        to == IF o = 0 THEN f ELSE o
    IN /\ ph' = [r \in Reqs |-> IF r = d THEN "done"
                                ELSE IF r = o THEN "render"
                                ELSE IF r \in J THEN "wait" ELSE ph[r]]
       /\ ep' = [r \in Reqs |-> IF r = o THEN e ELSE ep[r]]
       /\ on' = [r \in Reqs |-> IF r \in J /\ r # o THEN to ELSE on[r]]
       /\ fl' = to
Enter(J, f, e) == EnterAs(J, f, e, 0)

\* r's render settles its flight with nothing stored: its joiners ask again (only with
\* joiners_hang is anyone still joined to a stale render).
Joined(r) == {q \in Reqs : ph[q] = "wait" /\ on[q] = r}

\* A GET comes.
Get(r) ==
    /\ ph[r] = "idle"
    /\ ph' = [ph EXCEPT ![r] = "get"]
    /\ call' = [call EXCEPT ![r] = "sent"]
    /\ since' = [since EXCEPT ![r] = cleared]
    /\ tainted' = [tainted EXCEPT ![r] = Doubt]
    /\ UNCHANGED <<snap, ep, stale, on, got, via, fl, held, epoch, cleared, cph, ck, kept>>

\* A clear or a post (`k`) starts: the render in flight goes stale and its flight is dropped; the
\* requests that joined it ask again (with clear_keeps_flight, the flight stays; with joiners_hang,
\* they wait on the stale render). Its evict is sent.
Clear(k) ==
    LET drop == fl # 0 /\ ~Bug("clear_keeps_flight")
        J == IF drop /\ ~Bug("joiners_hang") THEN Joined(fl) ELSE {}
    IN
    /\ cph = "idle"
    /\ epoch < MaxClears
    /\ epoch' = epoch + 1
    /\ cph' = "sent"
    /\ ck' = k
    /\ stale' = IF drop THEN [stale EXCEPT ![fl] = TRUE] ELSE stale
    /\ Enter(J, IF drop THEN 0 ELSE fl, epoch + 1)
    /\ UNCHANGED <<call, snap, tainted, since, got, via, held, cleared, kept>>

App ==
    \/ \E r \in Reqs : Get(r)
    \/ \E k \in {"clear", "post"} : Clear(k)

\* r's get reads the store.
GetLands(r) ==
    /\ ph[r] = "get"
    /\ call[r] = "sent"
    /\ call' = [call EXCEPT ![r] = "landed"]
    /\ snap' = [snap EXCEPT ![r] = held]
    /\ UNCHANGED <<ph, tainted, ep, stale, on, since, got, via, fl, held, epoch, cleared, cph, ck,
                   kept>>

\* r's get answers: a copy is served, unless a guard doubts its version now or did when the get was
\* sent (with retract_checked_late, only now; with no_retract_check, never); else r joins the flight
\* or opens it (with no_join, it renders whatever is in flight).
GetAnswers(r) ==
    LET hit == /\ snap[r] # None
               /\ \/ Bug("no_retract_check")
                  \/ snap[r] > Doubt /\ (snap[r] > tainted[r] \/ Bug("retract_checked_late"))
    IN
    /\ ph[r] = "get"
    /\ call[r] = "landed"
    /\ call' = [call EXCEPT ![r] = "none"]
    /\ IF hit
       THEN /\ ph' = [ph EXCEPT ![r] = "done"]
            /\ got' = [got EXCEPT ![r] = snap[r]]
            /\ via' = [via EXCEPT ![r] = "hit"]
            /\ UNCHANGED <<ep, on, fl>>
       ELSE /\ IF Bug("no_join") /\ fl # 0
               THEN /\ ph' = [ph EXCEPT ![r] = "render"]
                    /\ ep' = [ep EXCEPT ![r] = epoch]
                    /\ UNCHANGED <<on, fl>>
               ELSE Enter({r}, fl, epoch)
            /\ UNCHANGED <<got, via>>
    /\ UNCHANGED <<snap, tainted, stale, since, held, epoch, cleared, cph, ck, kept>>

\* r's render ends: a stale one is sent to its visitor and settles its flight with nothing, and
\* its joiners ask again. One that ends while an evict of its page is out is sent to its visitor
\* and settles its flight with nothing stored, and its joiners render for themselves (with
\* put_during_evict, it puts). Any other puts its page. A request rendering for itself is sent to
\* its visitor.
Respond(r) ==
    LET J == Joined(r)
        skip == Evicting /\ ~Bug("put_during_evict")
    IN
    /\ IF ph[r] = "alone"
       THEN /\ ph' = [ph EXCEPT ![r] = "done"]
            /\ got' = [got EXCEPT ![r] = ep[r]]
            /\ via' = [via EXCEPT ![r] = "fresh"]
            /\ UNCHANGED <<ep, on, fl>>
       ELSE /\ ph[r] = "render"
            /\ IF stale[r]
               THEN /\ got' = [got EXCEPT ![r] = ep[r]]
                    /\ via' = [via EXCEPT ![r] = "fresh"]
                    /\ EnterAs(J, fl, epoch, r)
               ELSE IF skip
               THEN /\ ph' = [q \in Reqs |-> IF q = r THEN "done"
                                             ELSE IF q \in J THEN "alone" ELSE ph[q]]
                    /\ ep' = [q \in Reqs |-> IF q \in J THEN epoch ELSE ep[q]]
                    /\ got' = [got EXCEPT ![r] = ep[r]]
                    /\ via' = [via EXCEPT ![r] = "fresh"]
                    /\ fl' = IF fl = r THEN 0 ELSE fl
                    /\ UNCHANGED on
               ELSE /\ ph' = [ph EXCEPT ![r] = "put"]
                    /\ UNCHANGED <<ep, on, fl, got, via>>
    /\ call' = IF ph[r] = "render" /\ ~stale[r] /\ ~skip THEN [call EXCEPT ![r] = "sent"] ELSE call
    /\ UNCHANGED <<snap, tainted, stale, since, held, epoch, cleared, cph, ck, kept>>

\* r's put, or its take-back, lands.
Lands(r) ==
    /\ ph[r] \in {"put", "evict"}
    /\ call[r] = "sent"
    /\ call' = [call EXCEPT ![r] = "landed"]
    /\ held' = IF ph[r] = "put" THEN ep[r] ELSE None
    /\ UNCHANGED <<ph, snap, tainted, ep, stale, on, since, got, via, fl, epoch, cleared, cph, ck,
                   kept>>

\* r's put answers: a stale render takes its page back out (with no_retract, it is stored);
\* any other settles its flight with its page, served to its joiners (with join_unwoken, they are
\* never told).
PutAnswers(r) ==
    LET back == stale[r] /\ ~Bug("no_retract")
        J == Joined(r)
    IN
    /\ ph[r] = "put"
    /\ call[r] = "landed"
    /\ IF back
       THEN /\ ph' = [ph EXCEPT ![r] = "evict"]
            /\ call' = [call EXCEPT ![r] = "sent"]
            /\ UNCHANGED <<got, via, fl, kept>>
       ELSE /\ ph' = [q \in Reqs |-> IF q = r \/ (q \in J /\ ~Bug("join_unwoken")) THEN "done"
                                     ELSE ph[q]]
            /\ call' = [call EXCEPT ![r] = "none"]
            /\ got' = [q \in Reqs |-> IF q = r \/ (q \in J /\ ~Bug("join_unwoken")) THEN ep[r]
                                      ELSE got[q]]
            /\ via' = [q \in Reqs |-> IF q = r THEN "stored"
                                      ELSE IF q \in J /\ ~Bug("join_unwoken") THEN "join"
                                      ELSE via[q]]
            /\ fl' = IF fl = r THEN 0 ELSE fl
            /\ kept' = ep[r]
    /\ UNCHANGED <<snap, tainted, ep, stale, on, since, held, epoch, cleared, cph, ck>>

\* r's take-back answers: its render is sent to its visitor, and settles its flight with nothing.
EvictAnswers(r) ==
    /\ ph[r] = "evict"
    /\ call[r] = "landed"
    /\ call' = [call EXCEPT ![r] = "none"]
    /\ got' = [got EXCEPT ![r] = ep[r]]
    /\ via' = [via EXCEPT ![r] = "fresh"]
    /\ EnterAs(Joined(r), fl, epoch, r)
    /\ UNCHANGED <<snap, tainted, stale, since, held, epoch, cleared, cph, ck, kept>>

\* The clear's or the post's evict lands, then answers: the clear or the post answers.
ClearLands ==
    /\ cph = "sent"
    /\ cph' = "landed"
    /\ held' = None
    /\ UNCHANGED <<ph, call, snap, tainted, ep, stale, on, since, got, via, fl, epoch, cleared, ck,
                   kept>>

ClearAnswers ==
    /\ cph = "landed"
    /\ cph' = "idle"
    /\ cleared' = cleared + 1
    /\ UNCHANGED <<ph, call, snap, tainted, ep, stale, on, since, got, via, fl, held, epoch, ck,
                   kept>>

\* The outbox gives a post's evict up at its deadline while it is still out: the post answers.
GiveUp ==
    /\ ck = "post"
    /\ cph = "sent"
    /\ cph' = "gone"
    /\ cleared' = cleared + 1
    /\ UNCHANGED <<ph, call, snap, tainted, ep, stale, on, since, got, via, fl, held, epoch, ck,
                   kept>>

\* The given-up evict lands late, and answers (nothing waits for its answer).
GoneLands ==
    /\ cph = "gone"
    /\ cph' = "idle"
    /\ held' = None
    /\ UNCHANGED <<ph, call, snap, tainted, ep, stale, on, since, got, via, fl, epoch, cleared, ck,
                   kept>>

\* Each request is owed what it started: its store calls land and answer, its render ends. The
\* clear or the post is owed its evict, or, for a post, the outbox's deadline that gives it up.
Owers == {<<"clear", 0>>} \cup {<<"req", r>> : r \in Reqs}
Busy(o) == IF o[1] = "clear" THEN cph # "idle" ELSE P!Asked(ph[o[2]])
OwedBy(o) ==
    \/ o[1] = "clear" /\ (ClearLands \/ ClearAnswers \/ GiveUp \/ GoneLands)
    \/ o[1] = "req" /\ (GetLands(o[2]) \/ GetAnswers(o[2]) \/ Respond(o[2]))
    \/ o[1] = "req" /\ (Lands(o[2]) \/ PutAnswers(o[2]) \/ EvictAnswers(o[2]))

\* Nothing is out: no store call, and no clear or post.
Quiet == cph = "idle" /\ \A r \in Reqs : call[r] = "none"

NotBefore == \A r \in Reqs : P!NotBefore(ph[r] = "done", got[r], since[r])
NotKept == P!NotKept(held # None /\ held < epoch, Quiet)
LetGo == P!LetGo(\E r \in Reqs : ph[r] = "wait" /\ stale[on[r]])
Once ==
    \A r \in Reqs :
        ph[r] = "render" => P!Once(Cardinality({q \in Reqs : ph[q] = "render" /\ ep[q] = ep[r]}))
Stored == P!Stored(kept = epoch, held = epoch, Quiet)
Answered == \A r \in Reqs : P!Asked(ph[r]) ~> P!Answered(ph[r])
====

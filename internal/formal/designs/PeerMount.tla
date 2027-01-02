---- MODULE PeerMount ----
\* A peer's page reads, as mounts make them (packages/federation/src/peer.ts: the peer handle's
\* `doc`, `postDoc` and `drop`, its document cache, the app's vary store `peers` over a memory
\* backend, packages/core/src/server/vary-store.ts and vary-memory.ts; packages/federation/src/
\* mount.ts: a plain mount's load and a streamed mount; the thaw notices a peer sends, as
\* packages/federation/src/serve.ts applies them).
\*
\* One page of one peer, read by mounts: a plain mount's load, or a streamed mount that shows its
\* placeholder first. A read is answered from the copy kept while its ttl has not run out, joins the
\* call out for the page, or starts one (the store's one flight per key). A call asks the peer's
\* first origin, then the next when it gives no answer or answers 500 or above; the peer answers its
\* document, its error page (a document whose status is 500), a redirect, a 503, a 500, or nothing
\* (its connection drops, or it stays silent past the timeout),
\* and a document is of any version the peer had while the call was out. A request may end while
\* its read waits; the last one out cancels the call. A copy's ttl runs out (time is a step): the
\* store serves it no more, and a read that finds it waits on a call as on a miss. The peer
\* changes: a deploy or a publish of this page makes a new version of it, and sends a thaw notice,
\* taken later, in any order, or never, and a copy of one taken already may come again; notices for
\* other pages of the peer, as many as its changes, may come at any time. A notice is an evict by tags, which lets go every
\* call out of the store, whatever page it names: the reads waiting on it read again. A POST through
\* the peer clears the cache as it starts and again as it ends, and may change the page; it goes to
\* the first origin alone, whatever that answers.
\*
\* Not modelled: the cache's `max` (one page: it never fills), several pages and their keys, the
\* read that gives up after 16 let-gos (`federation_peer_read_dropped`: the sizes here let a read go
\* at most a few times), a call out past its copy's ttl (a call starts only with no copy to serve, so
\* no ttl runs while one is out), fragments that read varies (one walk, no per-visitor reads), widgets
\* (never cached; a static widget's card), deferred holes, a body that is not the peer's JSON
\* document, a POST that the peer applied but whose answer was lost, a notice that arrives while a
\* call's answer is being kept, the deploy thaw's checks and rounds, and the peer's own instances (one
\* process here, as the docs say of the cache).
EXTENDS Prelude, Planted

CONSTANTS MaxReads, MaxChanges, MaxPosts, Origins

Reads == 1..MaxReads
Notes == 1..MaxChanges
Kinds == {"load", "stream"}
Changes == {"deploy", "publish"}
\* What an origin answers an attempt with: a document (its page, its error page, a redirect) or
\* a failure (a 503, a 500, a connection that drops, an origin silent past the timeout, a body cut
\* partway).
Docs == {"ok", "errpage", "moved"}
Fails == {"busy", "broken", "silent", "hangs", "cut"}
Versions == 0..(MaxChanges + MaxPosts)
PostEnds == {"applied", "refused"}

\* pv: the peer's version of the page. known: the newest version of it the app has heard of (a
\* notice taken, a POST ended). entry: the copy kept (`expired`: its ttl ran out, and the store
\* serves it no more). flight: the call out for the page (`sent`: the last answer it had from an
\* origin so far; `reading`: its answer's headers came and its body is being read). rd: the reads,
\* each `idle` until it starts. notes: the thaw notices, by the change that sent them. others: the
\* notices for another page taken. loose: answers neither read nor let go. post: a POST out, how
\* many there were, and the origin it went to. last: the last step.
VARIABLES pv, known, entry, flight, rd, notes, others, loose, post, last

vars == <<pv, known, entry, flight, rd, notes, others, loose, post, last>>

P == INSTANCE PeerMountPromise

NoEntry == [has |-> FALSE, ver |-> 0, expired |-> FALSE, got |-> "ok"]
NoFlight == [out |-> FALSE, from |-> 0, at |-> 1, sent |-> "nothing", reading |-> FALSE]
Call(v) == [out |-> TRUE, from |-> v, at |-> 1, sent |-> "nothing", reading |-> FALSE]
Idle == [st |-> "idle", kind |-> "load", shown |-> "nothing"]
\* A read answered, or whose request ended: what it was shown is in the step that ended it.
Over == [st |-> "over", kind |-> "load", shown |-> "nothing"]
NoNote == [what |-> "deploy", ver |-> 0, st |-> "none"]

Init ==
    /\ pv = 0
    /\ known = 0
    /\ entry = NoEntry
    /\ flight = NoFlight
    /\ rd = [r \in Reads |-> Idle]
    /\ notes = [n \in Notes |-> NoNote]
    /\ others = 0
    /\ loose = 0
    /\ post = [out |-> FALSE, n |-> 0, at |-> 1]
    /\ last = [kind |-> "none"]

Max2(a, b) == IF a >= b THEN a ELSE b
Waiting == {r \in Reads : rd[r].st = "waiting"}

\* What a step that ends the call out without its landing says (`ends`: it ends it): nothing, as
\* its request ended it; or (`ended_said`) the peer's failure, when the first origin had answered.
EndSaid(ends) ==
    IF ends /\ flight.out /\ flight.sent # "nothing" /\ Bug("ended_said") THEN 1 ELSE 0

\* What a mount shows for what its read got: a streamed one shows the document, a moved link or
\* the unavailable card in its slot, and answers 200 (sent before the peer answered); a plain one
\* renders the page (its document, or the peer's error page with its status), redirects, or fails
\* its load with the call's status.
Shown(k, got) ==
    IF k = "stream"
    THEN CASE got = "ok" -> "doc"
           [] got = "errpage" /\ Bug("errpage_streamed") -> "doc"
           [] got = "moved" -> "movedcard"
           [] OTHER -> "card"
    ELSE CASE got \in {"ok", "errpage"} -> "page"
           [] got = "moved" -> "redirect"
           [] OTHER -> "error"
Code(k, got, status) ==
    IF k = "stream" THEN 200
    ELSE CASE got = "ok" -> 200
           [] got = "errpage" -> (IF Bug("errpage_200") THEN 200 ELSE 500)
           [] got = "moved" -> 302
           [] OTHER -> status

\* What read r of kind k is shown for what its call got.
View(r, k, got, status) ==
    [r |-> r, kind |-> k, got |-> got, status |-> status, shown |-> Shown(k, got),
     code |-> Code(k, got, status)]

\* Every read waiting is answered with what its call got (`Seen`: what each was shown).
AnswerAll == rd' = [r \in Reads |-> IF rd[r].st = "waiting" THEN Over ELSE rd[r]]
Seen(got, status) == {View(r, rd[r].kind, got, status) : r \in Waiting}

\* An evict lets the call out go (its fetch is aborted): the reads that waited on it read again,
\* find nothing to serve, and share a new call. `v`: the peer's version as they ask.
Again(v) ==
    flight' = IF Waiting # {} /\ ~Bug("dropped_reader_waits") THEN Call(v) ELSE NoFlight

\* The whole world moves (a POST's start or end): what is kept goes, and the call out goes with it.
WholeMoves(v) == entry' = NoEntry /\ Again(v)

\* What a notice that names the page does to the copy kept: it goes, or (`kept_after_notice`) stays.
Dropped == IF Bug("kept_after_notice") THEN entry ELSE NoEntry

\* Whether a notice for the page leaves the call out as it is (`notice_keeps_call`), in place of
\* letting it go.
KeepsCall == Bug("notice_keeps_call")

\* A read of kind k starts (each read is a request of its own, in order). A copy whose ttl has not
\* run out answers it at once; else (no copy, or one past its ttl) it joins the call out, or starts
\* one.
Starts(r, k) ==
    /\ rd[r].st = "idle"
    /\ \A q \in Reads : q < r => rd[q].st # "idle"
    /\ LET placeholder == IF k = "stream" /\ ~Bug("fallback_late") THEN "fallback" ELSE "nothing"
           wait == [Idle EXCEPT !.st = "waiting", !.kind = k, !.shown = placeholder]
           joins == flight.out /\ ~Bug("no_join")
           fresh == entry.has /\ ~entry.expired
           served == entry.has /\ (fresh \/ Bug("ttl_ignored")) /\ ~Bug("kept_unread") IN
       IF served
       THEN /\ rd' = [rd EXCEPT ![r] = Over]
            /\ last' = [kind |-> "read", r |-> r, k |-> k, found_kept |-> fresh,
                        found_out |-> flight.out, started |-> FALSE, served |-> TRUE,
                        expired |-> entry.expired, ver |-> entry.ver,
                        seen |-> {View(r, k, "ok", 0)}]
            /\ UNCHANGED flight
       ELSE /\ rd' = [rd EXCEPT ![r] = wait]
            /\ flight' = IF joins THEN flight ELSE Call(pv)
            /\ last' = [kind |-> "read", r |-> r, k |-> k, found_kept |-> fresh,
                        found_out |-> flight.out, started |-> ~joins, served |-> FALSE,
                        expired |-> FALSE, ver |-> 0, seen |-> {}]
    /\ UNCHANGED <<pv, known, entry, notes, others, loose, post>>

\* Read r's request ends while it waits; the last one out cancels the call, whether its body is
\* being read or not. (leave_hops_on: a cancelled call at an origin before the last goes on to
\* the next one instead.)
Leaves(r) ==
    /\ rd[r].st = "waiting"
    /\ rd' = [rd EXCEPT ![r] = Over]
    /\ LET cancels == Waiting = {r} /\ ~Bug("leave_keeps_call") IN
       /\ flight' =
              IF cancels
              THEN IF Bug("leave_hops_on") /\ flight.out /\ flight.at < Origins
                   THEN [flight EXCEPT !.at = @ + 1, !.reading = FALSE]
                   ELSE NoFlight
              ELSE flight
       /\ last' = [kind |-> "leave", r |-> r, cancelled |-> cancels, said |-> EndSaid(cancels)]
    /\ UNCHANGED <<pv, known, entry, notes, others, loose, post>>

\* The copy's ttl runs out: it stays where it is kept, and is served no more.
Ages ==
    /\ entry.has /\ ~entry.expired
    /\ entry' = [entry EXCEPT !.expired = TRUE]
    /\ last' = [kind |-> "ages"]
    /\ UNCHANGED <<pv, known, flight, rd, notes, others, loose, post>>

\* The peer changes (change n, in order): a deploy, or a publish of this page, makes a new version of
\* it, and sends a notice.
Change(n, c) ==
    /\ notes[n].st = "none"
    /\ \A m \in Notes : m < n => notes[m].st # "none"
    /\ pv' = pv + 1
    /\ notes' = [notes EXCEPT ![n] = [what |-> c, ver |-> pv', st |-> "pending"]]
    /\ last' = [kind |-> "change", n |-> n, c |-> c]
    /\ UNCHANGED <<known, entry, flight, rd, others, loose, post>>

\* What taking notice n does here: a deploy's names every page of the peer, a publish's this page's
\* tag; either drops the copy, and lets the call out go.
Apply(n) ==
    /\ entry' = Dropped
    /\ IF KeepsCall THEN UNCHANGED flight ELSE Again(pv)
    /\ known' = Max2(known, notes[n].ver)

\* The app takes notice n.
Notice(n) ==
    /\ notes[n].st = "pending"
    /\ Apply(n)
    /\ notes' = [notes EXCEPT ![n].st = "applied"]
    /\ last' = [kind |-> "notice", n |-> n, what |-> notes[n].what, dropped |-> entry' # entry,
                let_go |-> flight.out /\ ~KeepsCall, said |-> EndSaid(~KeepsCall)]
    /\ UNCHANGED <<pv, rd, others, loose, post>>

\* A copy of notice n, taken already, comes again (a retry, or the same notice forwarded by
\* another peer).
Copy(n) ==
    /\ notes[n].st = "applied"
    /\ IF Bug("copy_reapplied") THEN Apply(n) ELSE UNCHANGED <<entry, flight, known>>
    /\ LET let_go == Bug("copy_reapplied") /\ flight.out /\ ~KeepsCall IN
       last' = [kind |-> "copy", n |-> n, what |-> notes[n].what,
                dropped |-> entry' # entry \/ let_go, let_go |-> let_go, said |-> 0]
    /\ UNCHANGED <<pv, rd, notes, others, loose, post>>

\* A notice for another page of the peer is taken (its publish changed nothing of this page): the
\* copy kept stays, and the call out is let go all the same (an evict by tags fences the whole
\* store). There are as many as the peer's changes: notices that let a call go without end are the
\* read's 16 let-gos, not modelled.
Elsewhere ==
    /\ others < MaxChanges
    /\ others' = others + 1
    /\ entry' = IF Bug("thaw_drops_all") THEN NoEntry ELSE entry
    /\ Again(pv)
    /\ last' = [kind |-> "notice", n |-> 0, what |-> "other", dropped |-> entry' # entry,
                let_go |-> flight.out, said |-> EndSaid(TRUE)]
    /\ UNCHANGED <<pv, known, rd, notes, loose, post>>

\* A mounted form posts through the peer: the cache is cleared as it starts.
PostStarts ==
    /\ ~post.out /\ post.n < MaxPosts
    /\ post' = [out |-> TRUE, n |-> post.n + 1, at |-> 1]
    /\ WholeMoves(pv)
    /\ last' = [kind |-> "post", said |-> EndSaid(TRUE)]
    /\ UNCHANGED <<pv, known, rd, notes, others, loose>>

App ==
    \/ \E r \in Reads, k \in Kinds : Starts(r, k)
    \/ \E r \in Reads : Leaves(r)
    \/ Ages
    \/ \E n \in Notes, c \in Changes : Change(n, c)
    \/ \E n \in Notes : Notice(n)
    \/ \E n \in Notes : Copy(n)
    \/ Elsewhere
    \/ PostStarts

\* The call's attempt's headers are readable: its body is read from here, until a document lands
\* or the body is cut.
HeadersOk ==
    /\ flight.out
    /\ ~flight.reading
    /\ flight' = [flight EXCEPT !.reading = TRUE]
    /\ last' = [kind |-> "headers", at |-> flight.at, said |-> 0]
    /\ UNCHANGED <<pv, known, entry, rd, notes, others, loose, post>>

\* The call's attempt lands with a document of version v once its body is read: its reads are
\* answered, and a good document is kept (any other answer keeps nothing, and leaves a copy past
\* its ttl as it was).
LandsDoc(o, v) ==
    /\ flight.out
    /\ flight.reading
    /\ v >= flight.from /\ v <= pv
    /\ LET keeps == o = "ok" \/ (o = "errpage" /\ Bug("keep_errpage")) IN
       /\ AnswerAll
       /\ entry' = IF keeps THEN [has |-> TRUE, ver |-> v, expired |-> FALSE, got |-> o] ELSE entry
       /\ flight' = NoFlight
       /\ last' = [kind |-> "lands", o |-> o, v |-> v, at |-> flight.at, ended |-> TRUE,
                   answered |-> Waiting # {}, failed |-> FALSE, status |-> 0,
                   sent |-> flight.sent, seen |-> Seen(o, 0), said |-> 0]
    /\ UNCHANGED <<pv, known, notes, others, loose, post>>

\* An answer the call does not read is let go (bodies_left: left unread and uncounted up to 4).
LetGo(unread) ==
    loose' = IF unread /\ Bug("bodies_left") /\ loose < 4 THEN loose + 1 ELSE loose

\* The call's attempt fails with o: the next origin is asked, or, at the last, the call fails with
\* the status of the last answer it had, and so does every read waiting on it. A body cut partway
\* keeps the last answer it had (`sent`) and is only possible while reading.
LandsFail(o) ==
    /\ flight.out
    /\ (o = "cut") <=> flight.reading
    /\ LetGo(o \in {"busy", "broken"})
    /\ LET sent == IF o \in {"silent", "hangs", "cut"} THEN flight.sent ELSE o
           next == flight.at < Origins /\ ~Bug("no_failover")
                   /\ ~(Bug("cut_no_failover") /\ o = "cut")
           status == IF Bug("all_502") THEN 502
                     ELSE CASE sent = "busy" -> 503 [] sent = "nothing" -> 504 [] OTHER -> 502 IN
       /\ CASE next ->
                 /\ flight' = [flight EXCEPT !.at = @ + 1, !.sent = sent, !.reading = FALSE]
                 /\ UNCHANGED <<entry, rd>>
            [] Bug("retry_forever") ->
                 /\ flight' = [flight EXCEPT !.at = 1, !.sent = "nothing", !.reading = FALSE]
                 /\ UNCHANGED <<entry, rd>>
            [] OTHER ->
                 /\ AnswerAll
                 /\ entry' = IF Bug("keep_failure")
                             THEN [has |-> TRUE, ver |-> pv, expired |-> FALSE, got |-> o]
                             ELSE entry
                 /\ flight' = NoFlight
       /\ last' = [kind |-> "lands", o |-> o, v |-> 0, at |-> flight.at,
                   ended |-> ~next /\ ~Bug("retry_forever"), answered |-> FALSE,
                   failed |-> ~next /\ ~Bug("retry_forever"), status |-> status, sent |-> sent,
                   seen |-> IF next \/ Bug("retry_forever") THEN {} ELSE Seen("failed", status),
                   said |-> IF ~next /\ ~Bug("retry_forever") /\ ~Bug("failure_quiet") THEN 1 ELSE 0]
    /\ UNCHANGED <<pv, known, notes, others, post>>

\* The POST's answer lands: the peer applied it (a new version of the page) or refused it (a 503).
\* The cache is cleared again. (`post_fails_over`: a refused POST is sent again to the next origin,
\* which may write it twice.)
PostLands(o) ==
    /\ post.out
    /\ LetGo(o = "refused")
    /\ IF o = "refused" /\ post.at < Origins /\ Bug("post_fails_over")
       THEN /\ post' = [post EXCEPT !.at = @ + 1]
            /\ last' = [kind |-> "posted", o |-> o, failed |-> FALSE, said |-> 0]
            /\ UNCHANGED <<pv, known, entry, flight>>
       ELSE /\ post' = [post EXCEPT !.out = FALSE]
            /\ pv' = IF o = "applied" THEN pv + 1 ELSE pv
            /\ known' = IF o = "applied" THEN Max2(known, pv') ELSE known
            /\ IF Bug("post_end_no_move") THEN UNCHANGED <<entry, flight>> ELSE WholeMoves(pv')
            /\ last' = [kind |-> "posted", o |-> o, failed |-> o = "refused",
                        said |-> (IF o = "refused" THEN 1 ELSE 0) + EndSaid(~Bug("post_end_no_move"))]
    /\ UNCHANGED <<rd, notes, others>>

\* What the design owes: a call out ends (each attempt lands: the timeout bounds one that gets no
\* answer), and so does a POST.
Owers == {"fetch", "post"}
Busy(o) == IF o = "fetch" THEN flight.out \/ Waiting # {} ELSE post.out
OwedBy(o) ==
    \/ o = "fetch" /\ HeadersOk
    \/ o = "fetch" /\ \E d \in Docs, v \in Versions : LandsDoc(d, v)
    \/ o = "fetch" /\ \E f \in Fails : LandsFail(f)
    \/ o = "post" /\ \E e \in PostEnds : PostLands(e)

SharesOneCall == last.kind = "read" => P!SharesOneCall(last.found_out, last.started)

CancelledWhenAllLeft == P!CancelledWhenAllLeft(flight.out, Waiting)

KeptIsGood == P!KeptIsGood(entry.has, entry.got)

CachedNeverWaits ==
    last.kind = "read" => P!CachedNeverWaits(last.found_kept, rd[last.r].st = "over")

ByAge == last.kind = "read" => P!ByAge(last.served, last.expired)

\* A page a read is answered with: a copy kept, as the read starts, or the document a call landed
\* with, as the reads waiting on it are answered.
NeverFromBefore ==
    /\ last.kind = "read" /\ rd[last.r].st = "over" => P!NeverFromBefore(last.ver, known)
    /\ last.kind = "lands" /\ last.answered /\ last.o # "moved" => P!NeverFromBefore(last.v, known)

OtherTagsStay ==
    last.kind = "notice" /\ last.what = "other" => P!OtherTagsStay(last.dropped)

CopyAppliedOnce == last.kind = "copy" => P!CopyAppliedOnce(last.dropped)

FailsOver == last.kind = "lands" => P!FailsOver(last.failed, last.at, Origins)

PostToFirst == P!PostToFirst(post.at)

\* A call that failed is said once; a call a request's end, a notice or a POST ended says nothing.
SaidOnce ==
    /\ last.kind \in {"lands", "posted"} => P!SaidOnce(last.said, last.failed)
    /\ last.kind \in {"headers", "leave", "notice", "copy", "post"} => P!SaidOnce(last.said, FALSE)

FailureStatus == last.kind = "lands" /\ last.failed => P!FailureStatus(last.status, last.sent)

PlaceholderFirst ==
    \A r \in Reads : P!PlaceholderFirst(rd[r].kind = "stream", rd[r].st = "waiting", rd[r].shown)

\* What the reads a step answered were shown.
Answered == IF last.kind \in {"read", "lands"} THEN last.seen ELSE {}

Shows == \A a \in Answered : P!Shows(a.kind = "stream", a.got, a.status, a.shown, a.code)

Released == P!Released(loose)

Settles == \A r \in Reads : ~P!Settled(rd[r].st = "waiting") ~> P!Settled(rd[r].st = "waiting")
====

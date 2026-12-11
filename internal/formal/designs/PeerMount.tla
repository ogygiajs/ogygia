---- MODULE PeerMount ----
\* A peer's page reads, as mounts make them (packages/federation/src/peer.ts: the peer handle's
\* `doc`, `postDoc` and `drop`, its document cache, a keyed `flights` over a keyed `world`;
\* packages/federation/src/mount.ts: a plain mount's load and a streamed mount; the thaw notices a
\* peer sends, as packages/federation/src/serve.ts applies them).
\*
\* One page of one peer, read by mounts: a plain mount's load, or a streamed mount that shows its
\* placeholder first. A read is answered from the copy kept (fresh, or stale and refreshed in the
\* background by one call), joins the call out for the page, or starts one. A call asks the peer's
\* first origin, then the next when it gives no answer or answers 500 or above; the peer answers its
\* document, its error page (a document whose status is 500), a redirect, a 503, a 500, or nothing
\* (its connection drops, or it stays silent past the timeout),
\* and a document is of any version the peer had while the call was out. A request may end while
\* its read waits; the last one out cancels the call. A copy's ttl runs out (time is a step), and
\* the copy stays, stale. The peer changes: a deploy or a publish of this page makes a new version
\* of it, and sends a thaw notice, taken later, in any order, or never, and a copy of one taken
\* already may come again; a notice for another page of the peer may come at any time. A POST
\* through the peer clears the cache as it starts and again as it ends, and may change the page; it
\* goes to the first origin alone, whatever that answers.
\*
\* Not modelled: the cache's `max` (one page: it never fills), several pages and their keys, the
\* read that gives up after 16 drops (`federation_peer_read_dropped`: the sizes here drop a read at
\* most a few times), widgets (never cached; a static widget's card), deferred holes, a body that is
\* not the peer's JSON document, a POST that the peer applied but whose answer was lost, a notice
\* that arrives while its copy applies, the deploy thaw's checks and rounds, and the peer's own
\* instances (one process here, as the docs say of the cache).
EXTENDS Prelude, Planted

CONSTANTS MaxReads, MaxChanges, MaxPosts, Origins

Reads == 1..MaxReads
Notes == 1..MaxChanges
Kinds == {"load", "stream"}
Changes == {"deploy", "publish"}
\* What an origin answers an attempt with: a document (its page, its error page, a redirect) or
\* a failure (a 503, a 500, a connection that drops, an origin silent past the timeout).
Docs == {"ok", "errpage", "moved"}
Fails == {"busy", "broken", "silent", "hangs"}
Versions == 0..(MaxChanges + MaxPosts)
PostEnds == {"applied", "refused"}

\* pv: the peer's version of the page. known: the newest version of it the app has heard of (a
\* notice taken, a POST ended). entry: the copy kept. flight: the call out for the page (`sent`: the
\* last answer it had from an origin so far, `moved`: a notice named the page while it was out and
\* nothing was kept). rd: the reads, each `idle` until it starts. notes: the thaw notices, by the
\* change that sent them. post: a POST out, how many there were, and the origin it went to. last:
\* the last step.
VARIABLES pv, known, entry, flight, rd, notes, post, last

vars == <<pv, known, entry, flight, rd, notes, post, last>>

P == INSTANCE PeerMountPromise

NoEntry == [has |-> FALSE, ver |-> 0, stale |-> FALSE, got |-> "ok"]
NoFlight == [out |-> FALSE, kind |-> "read", from |-> 0, moved |-> FALSE, at |-> 1, sent |-> "nothing"]
Call(kind, v) == [out |-> TRUE, kind |-> kind, from |-> v, moved |-> FALSE, at |-> 1, sent |-> "nothing"]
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

\* The call out for the page goes, and the copy kept with it: the reads that waited on it read
\* again, and find nothing kept, so they share a new call.
\* `v`: the peer's version as they ask.
Again(v) ==
    flight' = IF Waiting # {} /\ ~Bug("dropped_reader_waits") THEN Call("read", v) ELSE NoFlight

\* The whole world moves (a notice for every page of the peer, a POST's start or end): what is kept
\* goes, and the call out goes with it.
WholeMoves(v) == entry' = NoEntry /\ Again(v)

\* What a notice does to the copy kept: it goes, or (`kept_after_notice`) stays.
Dropped == IF Bug("kept_after_notice") THEN entry ELSE NoEntry

\* A notice names the page's tags: a copy kept goes, with a refresh out beside it; a call with
\* nothing kept yet goes on, and its answer is judged once it lands.
PageMoves ==
    IF entry.has
    THEN entry' = Dropped /\ Again(pv)
    ELSE /\ entry' = entry
         /\ flight' = IF flight.out THEN [flight EXCEPT !.moved = TRUE] ELSE flight

\* A read of kind k starts (each read is a request of its own, in order).
Starts(r, k) ==
    /\ rd[r].st = "idle"
    /\ \A q \in Reads : q < r => rd[q].st # "idle"
    /\ LET placeholder == IF k = "stream" /\ ~Bug("fallback_late") THEN "fallback" ELSE "nothing"
           wait == [Idle EXCEPT !.st = "waiting", !.kind = k, !.shown = placeholder]
           refreshes == ~flight.out \/ Bug("refresh_each")
           joins == flight.out /\ ~Bug("no_join") IN
       CASE entry.has /\ ~entry.stale ->
              /\ rd' = [rd EXCEPT ![r] = Over]
              /\ last' = [kind |-> "read", r |-> r, k |-> k, found_kept |-> TRUE,
                          found_out |-> flight.out, started |-> FALSE, ver |-> entry.ver,
                          seen |-> {View(r, k, "ok", 0)}]
              /\ UNCHANGED flight
         [] entry.has /\ entry.stale /\ Bug("stale_waits") ->
              /\ rd' = [rd EXCEPT ![r] = wait]
              /\ flight' = IF flight.out THEN flight ELSE Call("refresh", pv)
              /\ last' = [kind |-> "read", r |-> r, k |-> k, found_kept |-> TRUE,
                          found_out |-> flight.out, started |-> ~flight.out, ver |-> entry.ver,
                          seen |-> {}]
         [] entry.has /\ entry.stale /\ ~Bug("stale_waits") ->
              /\ rd' = [rd EXCEPT ![r] = Over]
              /\ flight' = IF refreshes THEN Call("refresh", pv) ELSE flight
              /\ last' = [kind |-> "read", r |-> r, k |-> k, found_kept |-> TRUE,
                          found_out |-> flight.out, started |-> refreshes, ver |-> entry.ver,
                          seen |-> {View(r, k, "ok", 0)}]
         [] OTHER ->
              /\ rd' = [rd EXCEPT ![r] = wait]
              /\ flight' = IF joins THEN flight ELSE Call("read", pv)
              /\ last' = [kind |-> "read", r |-> r, k |-> k, found_kept |-> FALSE,
                          found_out |-> flight.out, started |-> ~joins, ver |-> 0, seen |-> {}]
    /\ UNCHANGED <<pv, known, entry, notes, post>>

\* Read r's request ends while it waits; the last one out cancels a read's call.
Leaves(r) ==
    /\ rd[r].st = "waiting"
    /\ rd' = [rd EXCEPT ![r] = Over]
    /\ LET alone == Waiting = {r}
           cancels == alone /\ flight.kind = "read" /\ ~Bug("leave_keeps_call") IN
       /\ flight' = IF cancels THEN NoFlight ELSE flight
       /\ last' = [kind |-> "leave", r |-> r, cancelled |-> cancels, said |-> EndSaid(cancels)]
    /\ UNCHANGED <<pv, known, entry, notes, post>>

\* The copy's ttl runs out.
Ages ==
    /\ entry.has /\ ~entry.stale
    /\ entry' = IF Bug("ttl_evicts") THEN NoEntry ELSE [entry EXCEPT !.stale = TRUE]
    /\ last' = [kind |-> "ages"]
    /\ UNCHANGED <<pv, known, flight, rd, notes, post>>

\* The peer changes (change n, in order): a deploy, or a publish of this page, makes a new version of
\* it, and sends a notice.
Change(n, c) ==
    /\ notes[n].st = "none"
    /\ \A m \in Notes : m < n => notes[m].st # "none"
    /\ pv' = pv + 1
    /\ notes' = [notes EXCEPT ![n] = [what |-> c, ver |-> pv', st |-> "pending"]]
    /\ last' = [kind |-> "change", n |-> n, c |-> c]
    /\ UNCHANGED <<known, entry, flight, rd, post>>

\* What taking notice n does here: a deploy's names every page of the peer, a publish's this page's
\* tag.
Apply(n) ==
    /\ IF notes[n].what = "deploy" THEN entry' = Dropped /\ Again(pv) ELSE PageMoves
    /\ known' = Max2(known, notes[n].ver)

\* The app takes notice n.
Notice(n) ==
    /\ notes[n].st = "pending"
    /\ Apply(n)
    /\ notes' = [notes EXCEPT ![n].st = "applied"]
    /\ last' = [kind |-> "notice", n |-> n, what |-> notes[n].what,
                dropped |-> entry' # entry \/ flight' # flight,
                said |-> EndSaid(notes[n].what = "deploy" \/ entry.has)]
    /\ UNCHANGED <<pv, rd, post>>

\* A copy of notice n, taken already, comes again (a retry, or the same notice forwarded by
\* another peer).
Copy(n) ==
    /\ notes[n].st = "applied"
    /\ IF Bug("copy_reapplied") THEN Apply(n) ELSE UNCHANGED <<entry, flight, known>>
    /\ last' = [kind |-> "copy", n |-> n, what |-> notes[n].what,
                dropped |-> entry' # entry \/ flight' # flight, said |-> 0]
    /\ UNCHANGED <<pv, rd, notes, post>>

\* A notice for another page of the peer is taken (its publish changed nothing of this page).
Elsewhere ==
    /\ IF Bug("thaw_drops_all") THEN entry' = NoEntry /\ Again(pv) ELSE UNCHANGED <<entry, flight>>
    /\ last' = [kind |-> "notice", n |-> 0, what |-> "other",
                dropped |-> entry' # entry \/ flight' # flight, said |-> 0]
    /\ UNCHANGED <<pv, known, rd, notes, post>>

\* A mounted form posts through the peer: the cache is cleared as it starts.
PostStarts ==
    /\ ~post.out /\ post.n < MaxPosts
    /\ post' = [out |-> TRUE, n |-> post.n + 1, at |-> 1]
    /\ WholeMoves(pv)
    /\ last' = [kind |-> "post", said |-> EndSaid(TRUE)]
    /\ UNCHANGED <<pv, known, rd, notes>>

App ==
    \/ \E r \in Reads, k \in Kinds : Starts(r, k)
    \/ \E r \in Reads : Leaves(r)
    \/ Ages
    \/ \E n \in Notes, c \in Changes : Change(n, c)
    \/ \E n \in Notes : Notice(n)
    \/ \E n \in Notes : Copy(n)
    \/ Elsewhere
    \/ PostStarts

\* The call's attempt lands with a document of version v. A call a notice moved the page under is
\* read again when its document carries the page's tag (the page, or its error page; a redirect
\* carries the peer's alone); else its reads are answered, and a good document is kept (a
\* refresh's other answers leave the copy beside it).
LandsDoc(o, v) ==
    /\ flight.out
    /\ v >= flight.from /\ v <= pv
    /\ LET again == flight.moved /\ o # "moved" /\ ~Bug("land_ignores_move")
           keeps == o = "ok" \/ (o = "errpage" /\ Bug("keep_errpage")) IN
       /\ IF again
          THEN /\ Again(pv)
               /\ UNCHANGED <<entry, rd>>
          ELSE /\ AnswerAll
               /\ entry' = CASE keeps -> [has |-> TRUE, ver |-> v, stale |-> FALSE, got |-> o]
                             [] Bug("failed_refresh_drops") -> NoEntry
                             [] OTHER -> entry
               /\ flight' = NoFlight
       /\ last' = [kind |-> "lands", o |-> o, v |-> v, at |-> flight.at, ended |-> ~again,
                   answered |-> ~again /\ Waiting # {}, failed |-> FALSE, status |-> 0,
                   sent |-> flight.sent, seen |-> IF again THEN {} ELSE Seen(o, 0), said |-> 0]
    /\ UNCHANGED <<pv, known, notes, post>>

\* The call's attempt fails with o: the next origin is asked, or, at the last, the call fails with
\* the status of the last answer it had, and so does every read waiting on it.
LandsFail(o) ==
    /\ flight.out
    /\ LET sent == IF o \in {"silent", "hangs"} THEN flight.sent ELSE o
           next == flight.at < Origins /\ ~Bug("no_failover")
           status == IF Bug("all_502") THEN 502
                     ELSE CASE sent = "busy" -> 503 [] sent = "nothing" -> 504 [] OTHER -> 502 IN
       /\ CASE next ->
                 /\ flight' = [flight EXCEPT !.at = @ + 1, !.sent = sent]
                 /\ UNCHANGED <<entry, rd>>
            [] Bug("retry_forever") ->
                 /\ flight' = [flight EXCEPT !.at = 1, !.sent = "nothing"]
                 /\ UNCHANGED <<entry, rd>>
            [] OTHER ->
                 /\ AnswerAll
                 /\ entry' = CASE Bug("keep_failure") -> [has |-> TRUE, ver |-> pv, stale |-> FALSE, got |-> o]
                               [] Bug("failed_refresh_drops") -> NoEntry
                               [] OTHER -> entry
                 /\ flight' = NoFlight
       /\ last' = [kind |-> "lands", o |-> o, v |-> 0, at |-> flight.at,
                   ended |-> ~next /\ ~Bug("retry_forever"), answered |-> FALSE,
                   failed |-> ~next /\ ~Bug("retry_forever"), status |-> status, sent |-> sent,
                   seen |-> IF next \/ Bug("retry_forever") THEN {} ELSE Seen("failed", status),
                   said |-> IF ~next /\ ~Bug("retry_forever") /\ ~Bug("failure_quiet") THEN 1 ELSE 0]
    /\ UNCHANGED <<pv, known, notes, post>>

\* The POST's answer lands: the peer applied it (a new version of the page) or refused it (a 503).
\* The cache is cleared again. (`post_fails_over`: a refused POST is sent again to the next origin,
\* which may write it twice.)
PostLands(o) ==
    /\ post.out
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
    /\ UNCHANGED <<rd, notes>>

\* What the design owes: a call out ends (each attempt lands: the timeout bounds one that gets no
\* answer), and so does a POST.
Owers == {"fetch", "post"}
Busy(o) == IF o = "fetch" THEN flight.out \/ Waiting # {} ELSE post.out
OwedBy(o) ==
    \/ o = "fetch" /\ \E d \in Docs, v \in Versions : LandsDoc(d, v)
    \/ o = "fetch" /\ \E f \in Fails : LandsFail(f)
    \/ o = "post" /\ \E e \in PostEnds : PostLands(e)

SharesOneCall == last.kind = "read" => P!SharesOneCall(last.found_out, last.started)

CancelledWhenAllLeft == P!CancelledWhenAllLeft(flight.out /\ flight.kind = "read", Waiting)

KeptIsGood == P!KeptIsGood(entry.has, entry.got)

RefreshKeepsGood ==
    [][last'.kind = "lands" /\ last'.ended =>
         P!RefreshKeepsGood(entry.has, last'.o, entry, entry')]_vars

CachedNeverWaits ==
    last.kind = "read" => P!CachedNeverWaits(last.found_kept, rd[last.r].st = "over")

NotByAge == last.kind = "ages" => P!NotByAge(TRUE, entry.has)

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
    /\ last.kind \in {"leave", "notice", "copy", "post"} => P!SaidOnce(last.said, FALSE)

FailureStatus == last.kind = "lands" /\ last.failed => P!FailureStatus(last.status, last.sent)

PlaceholderFirst ==
    \A r \in Reads : P!PlaceholderFirst(rd[r].kind = "stream", rd[r].st = "waiting", rd[r].shown)

\* What the reads a step answered were shown.
Answered == IF last.kind \in {"read", "lands"} THEN last.seen ELSE {}

Shows == \A a \in Answered : P!Shows(a.kind = "stream", a.got, a.status, a.shown, a.code)

Settles == \A r \in Reads : ~P!Settled(rd[r].st = "waiting") ~> P!Settled(rd[r].st = "waiting")
====

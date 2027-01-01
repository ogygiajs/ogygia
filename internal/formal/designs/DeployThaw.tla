---- MODULE DeployThaw ----
\* A producer's deploy thaw (packages/federation/src/serve.ts: deploy_thaw_check, check_deploy and
\* the `deploy thaw` machine, read from its generated module; federate.ts: broadcast_thaw over the
\* outbox of deploy notices). A federation request (a fragment or widget request the producer
\* answers) starts the check, joins the one running, or does nothing (done, or one to try again that
\* is not due). A check of an app that exposes nothing ends done. Else, with no thaw owed yet, it
\* asks the store which build it saw last (the store moves the record to this build as it answers,
\* or fails, before or after its record moved): another build mints a notice owed to every peer;
\* the same build, or none remembered, ends it done. With a thaw owed, it sends the notice to the
\* peers it is owed to, each through the outbox, which ends taken or given up after its own tries
\* (ThawNotices'). Once every send ended, the round ends: done when no peer missed it; else the
\* thaw is owed to those that did, tried again by a request at least 30 s later, until the rounds
\* are spent, when a warning names them. A store that failed is tried again the same way, and the
\* check answers from the build the instance read before the record moved, so a store whose record
\* moved before it failed still owes the thaw (put_lands_lost, #2853). Once this instance read the
\* record (kept from its first read, whether a call failed after it wrote or before), a newer
\* build's instance may move it to its own build, or the store may lose it; a store call tried
\* again then writes this build only over the record it read or over none, so it never writes over
\* the newer build's (writes_over_newer, #2855), and a record lost is written again (empty_kept).
\* A call that goes on past its read of the build before snapshots that build's pages for `warm`,
\* then evicts them at origin and queues their edge purges, the last one after the deploy drain
\* (postrender's deploy check, its spec §14.1): a snapshot written after the evict finds nothing
\* (snapshot_after_evict), and copies a draining old instance stores after the first purges need
\* the drain's (no_drain_purge).
\*
\* Not modelled: `deploy: 'manual'` (no check at all), other instances of the same build sharing
\* the store (the store's record is moved by whichever answers first; here one instance asks it), a
\* newer build moving the record before this instance first read it (it reads as the build before:
\* no instance can tell which of two builds is newer), a newer build moving the record between a
\* call's read and its write (one step: the store has no write that holds only if the record is
\* still what was read; that gap is no instant: on every try that writes after a build before, first
\* or again, it spans the whole evict of that build, at origin and every edge, which can take
\* seconds), the store losing its record after it answered, the store losing a newer build's record
\* (an older build's retry then writes over it; serving stays safe, but the next deploy skips
\* dropping the newer build's pages), an older build moving the record, the outbox's
\* own tries inside a send (ThawNotices), an app with no store (the check ends done, as with none
\* remembered), a failed answer the store keeps for its own 30 s and shares with the page path (a
\* retry here always asks anew), a request that is no federation request (it never starts a
\* check), the time between requests past the 30 s wait (one step: the wait passes), the purges
\* at once and at `settledMs` (EdgeWalk's and PageFresh's), the purges' own tries, the marker's
\* `sources` (the edge's keys carry them: EdgeWalk's) and its `previous` (what `lastBuild` answers
\* once it moved: warm's read, not the check's), and the KV edge's pointer (KvsPublish's).
EXTENDS Prelude, Planted

CONSTANTS Peers, Rounds

VARIABLES phase, stage, producer, first, marker, read, heard, answers, due, owed, ids, rounds, sends,
    named, warns, snap, old, drain

vars == <<phase, stage, producer, first, marker, read, heard, answers, due, owed, ids, rounds, sends,
          named, warns, snap, old, drain>>

P == INSTANCE DeployThawPromise

Machine == INSTANCE Machine_federation_serve_deploy_thaw WITH state <- phase, stopped <- FALSE

\* Every move of the check is along an arrow of its machine.
Arrows == phase' # phase => phase' \in Machine!Steps[phase]

\* producer: whether the app exposes a page or a widget. marker: the build the store saw last (the
\* one before, this one, a newer one, or none it remembers), and first: where it was at the deploy. read: what this
\* instance first read of the record, kept once a store call failed after reading it ("unread" until then). heard: what the store answered. due: the wait after
\* the last try has passed. owed: the peers the thaw is owed to (none before it is found due).
\* sends: each peer's send of this round. snap: the snapshot of the build before's pages (none
\* written, full, or written after they were gone: empty). old: whether those pages were evicted at
\* origin. drain: whether their purge after the deploy drain is queued.
Init ==
    /\ phase = Machine!Initial
    /\ stage = "none"
    /\ producer \in BOOLEAN
    /\ marker \in {"before", "this", "none"}
    /\ first = marker
    /\ read = "unread"
    /\ heard = "none"
    /\ answers = 0
    /\ due = TRUE
    /\ owed = {}
    /\ ids = 0
    /\ rounds = 0
    /\ sends = [p \in Peers |-> "none"]
    /\ named = {}
    /\ warns = 0
    /\ snap = "none"
    /\ old = "kept"
    /\ drain = FALSE

\* A round goes out to `to`.
SendsTo(to) ==
    /\ stage' = "sending"
    /\ sends' = [p \in Peers |-> IF p \in to THEN "out" ELSE "none"]
    /\ rounds' = rounds + 1

\* A federation request: it starts the check when one is not running and is due, else it joins the
\* one running or does nothing.
Request ==
    IF phase = "unchecked" /\ (due \/ Bug("retry_early"))
    THEN /\ phase' = "checking"
         /\ Arrows
         /\ IF ~producer /\ ~Bug("consumer_sends")
            THEN stage' = "start" /\ UNCHANGED <<sends, rounds>>
            ELSE IF owed = {}
            THEN stage' = "asking" /\ UNCHANGED <<sends, rounds>>
            ELSE SendsTo(IF Bug("resend_all") THEN Peers ELSE owed)
         /\ UNCHANGED <<producer, first, marker, read, heard, answers, due, owed, ids, named, warns,
                        snap, old, drain>>
    ELSE UNCHANGED vars

\* A newer build's instance moves the store's record to its own build, once this instance read the
\* record and a call of its failed after.
NewerDeploys ==
    /\ read # "unread" /\ marker # "newer"
    /\ marker' = "newer"
    /\ UNCHANGED <<phase, stage, producer, first, read, heard, answers, due, owed, ids, rounds, sends, named, warns,
                    snap, old, drain>>

\* The store loses its record of this build or the one before (flushed, or evicted), once this
\* instance read the record and a call of its failed after, before the store answered it.
StoreLoses ==
    /\ read # "unread" /\ answers = 0 /\ marker \in {"before", "this"}
    /\ marker' = "none"
    /\ UNCHANGED <<phase, stage, producer, first, read, heard, answers, due, owed, ids, rounds, sends, named, warns,
                    snap, old, drain>>

\* The wait after the last try passes.
WaitPasses ==
    /\ phase = "unchecked" /\ ~due
    /\ due' = TRUE
    /\ UNCHANGED <<phase, stage, producer, first, marker, read, heard, answers, owed, ids, rounds, sends, named, warns,
                    snap, old, drain>>

App ==
    \/ Request
    \/ WaitPasses
    \/ NewerDeploys
    \/ StoreLoses

\* The check ends: done, or to be tried again once the wait passed.
Done ==
    /\ phase' = "done"
    /\ stage' = "none"
    /\ Arrows
Again ==
    /\ phase' = "unchecked"
    /\ stage' = "none"
    /\ due' = FALSE
    /\ Arrows

\* An app that exposes nothing: its check ends done.
NotProducer ==
    /\ stage = "start"
    /\ Done
    /\ UNCHANGED <<producer, first, marker, read, heard, answers, due, owed, ids, rounds, sends, named, warns,
                    snap, old, drain>>

\* Whether a call of this instance may write this build: only over the record it read, its own, or
\* none (no build is newer than none).
Writes(was) ==
    \/ marker \in {was, "this"}
    \/ marker = "none" /\ ~Bug("empty_kept")
    \/ Bug("writes_over_newer")

\* Whether a call that read `was` goes on past its read to the evict and the write: it read another
\* build, and the record is not this build's yet and may be written.
GoesOn(was) == was # "this" /\ marker # "this" /\ Writes(was)

\* A call that read the build before and writes: it snapshots that build's pages, evicts them at
\* origin and queues their edge purges, the last after the deploy drain.
Evicts(was) ==
    IF was = "before"
    THEN /\ snap' = IF Bug("snapshot_after_evict") THEN "empty" ELSE "full"
         /\ old' = "evicted"
         /\ drain' = (drain \/ ~Bug("no_drain_purge"))
    ELSE UNCHANGED <<snap, old, drain>>

\* What the check hears the store read: what this instance first read, once a call failed after it.
Was == IF read = "unread" THEN marker ELSE read

\* The store answers which build it saw last, and moves its record to this one, unless another
\* build moved it since. The check hears what the instance read before a failed call, if one did.
StoreAnswers ==
    /\ stage = "asking"
    /\ LET was == Was
           said == CASE was = "before" -> "other"
                     [] was = "this" -> "same"
                     [] OTHER -> "nothing"
       IN /\ heard' = said
          /\ IF said = "other" \/ (Bug("same_sends") /\ said = "same")
             THEN /\ ids' = ids + 1
                  /\ owed' = Peers
                  /\ SendsTo(Peers)
                  /\ UNCHANGED phase
             ELSE Done /\ UNCHANGED <<ids, owed, sends, rounds>>
          /\ marker' = IF Writes(was) THEN "this" ELSE marker
          /\ IF Writes(was) THEN Evicts(was) ELSE UNCHANGED <<snap, old, drain>>
    /\ answers' = answers + 1
    /\ UNCHANGED <<producer, first, read, due, named, warns>>

\* The store fails to answer: before the call read its record, after it read it and before it wrote
\* (the evict of the build before failed, its snapshot written), or after its write landed and its
\* answer was lost. The check is tried again later, and keeps what the instance first read. A call
\* goes past its read only when it would write.
StoreFails ==
    /\ stage = "asking"
    /\ \E how \in {"unread", "read", "moved"} :
        /\ how # "unread" => GoesOn(Was)
        /\ marker' = IF how = "moved" THEN "this" ELSE marker
        /\ read' = IF how = "unread" \/ read # "unread" \/ (how = "moved" /\ Bug("put_lands_lost"))
                   THEN read ELSE marker
        /\ CASE how = "moved" -> Evicts(Was)
             [] how = "read" /\ Was = "before" /\ ~Bug("snapshot_after_evict") ->
                    snap' = "full" /\ UNCHANGED <<old, drain>>
             [] OTHER -> UNCHANGED <<snap, old, drain>>
    /\ IF Bug("store_fail_done") THEN Done /\ UNCHANGED due ELSE Again
    /\ UNCHANGED <<producer, first, heard, answers, owed, ids, rounds, sends, named, warns>>

\* Peer p's send of this round ends: taken, or given up after the outbox's tries.
Ends(p, how) ==
    /\ sends[p] = "out"
    /\ sends' = [sends EXCEPT ![p] = how]
    /\ UNCHANGED <<phase, stage, producer, first, marker, read, heard, answers, due, owed, ids, rounds, named, warns,
                    snap, old, drain>>

\* Every send of the round ended: done, the thaw owed to who missed it, or the rounds spent.
RoundEnds ==
    /\ stage = "sending"
    /\ \A p \in Peers : sends[p] # "out"
    /\ LET missed == {p \in Peers : sends[p] = "missed"} IN
       IF missed = {}
       THEN /\ Done
            /\ owed' = {}
            /\ sends' = [p \in Peers |-> "none"]
            /\ UNCHANGED <<due, ids, rounds, named, warns>>
       ELSE IF Bug("resend_at_once")
       THEN /\ owed' = missed
            /\ sends' = [p \in Peers |-> IF p \in missed THEN "out" ELSE "none"]
            /\ UNCHANGED <<phase, stage, due, ids, rounds, named, warns>>
       ELSE IF rounds < Rounds \/ (Bug("one_more_round") /\ rounds = Rounds)
       THEN /\ Again
            /\ owed' = IF Bug("asks_each_round") THEN {} ELSE missed
            /\ sends' = [p \in Peers |-> "none"]
            /\ ids' = IF Bug("new_id_each_round") THEN ids + 1 ELSE ids
            /\ UNCHANGED <<rounds, named, warns>>
       ELSE /\ Done
            /\ owed' = missed
            /\ sends' = [p \in Peers |-> "none"]
            /\ named' = IF Bug("warn_names_all") THEN Peers ELSE missed
            /\ warns' = IF Bug("never_warns") THEN warns ELSE warns + 1
            /\ UNCHANGED <<due, ids, rounds>>
    /\ ~(Bug("round_never_ends") /\ \E p \in Peers : sends[p] = "missed")
    /\ UNCHANGED <<producer, first, marker, read, heard, answers, snap, old, drain>>

\* What is owed: a check started ends (the store's call returns or throws, each send ends, the round
\* ends).
Owers == {"check"}
Busy(o) == phase = "checking"
OwedBy(o) ==
    \/ NotProducer
    \/ StoreAnswers
    \/ StoreFails
    \/ \E p \in Peers : Ends(p, "took")
    \/ \E p \in Peers : Ends(p, "missed")
    \/ RoundEnds

Sent == ids > 0

OnlyProducers == P!OnlyProducers(producer, Sent)
NewBuild == P!NewBuild(Sent, heard = "other")
AskedOnce == P!AskedOnce(answers)
SameId == P!SameId(ids)
SentTo ==
    [][(\E p \in Peers : sends[p] # "out" /\ sends'[p] = "out")
        => P!SentTo({p \in Peers : sends'[p] = "out"}, owed')]_vars
RoundsCapped == P!RoundsCapped(rounds, Rounds)
Named == P!Named(warns > 0, named, owed, rounds, Rounds)
NeverLost ==
    P!NeverLost(phase = "done" /\ producer, first # "before",
                Sent /\ owed = {}, warns > 0)
Moved == P!Moved(phase = "done" /\ producer, marker \in {"this", "newer"})
KeepsNewer == [][P!KeepsNewer(marker = "newer", marker' = "newer")]_vars
AfterWait == [][phase = "unchecked" /\ phase' = "checking" => P!AfterWait(TRUE, due)]_vars
WarmSeesPrevious == P!WarmSeesPrevious(old = "evicted", snap = "full")
DrainPurged == P!DrainPurged(old = "evicted", drain)
CheckEnds == ~P!Ended(phase = "checking") ~> P!Ended(phase = "checking")
====

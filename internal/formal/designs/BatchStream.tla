---- MODULE BatchStream ----
\* One batch of holes answered in one streamed response: the client's `streamFrames`
\* (packages/core/src/runtime/frame-nav.ts, the `batch-stream` machine) with the frame store's parts
\* (packages/core/src/runtime/frame-store.ts: `reserve`, `write`, `release`, `fail`, the
\* `frame-part` machine), and the server's `batch_stream` and `build_parcel`
\* (packages/core/src/server/stream-regions.ts).
\*
\* The batch reserves a part at each hole's address, and a hole joined to its part waits there
\* (`ensure` joins the part's flight). The server answers: a stream (each call renders, and each
\* answer goes out as its parcel when it settles; once every call settled, the done mark), a server
\* error or a 429 to the whole batch (every part fails), another refusal (every part is missed) or
\* none at all (the request fails: every part is missed). The client reads the parcels as the
\* network hands them on, and writes each into its slot's address. The batch ends at the done mark,
\* when the body breaks off, when the page that sent it ends (an abort), or when it stalls (time
\* passes past the stream policy's deadline with no bytes, sending or reading). At every end, the
\* parts it did not carry are missed, and their holes ask on their own. The client lets go of the
\* body as it ends: what the network still holds is lost, and the server hears it was let go
\* (`cancel`), so a render that settles after drops its parcel.
\*
\* The first slot's answer carries a `</template>` of its own, a forged parcel for the next slot (a
\* web component's declarative shadow root, or content the app took in): the server frames it by
\* its length, so the client reads it whole.
\*
\* Not modelled: a navigation that holds the batch on for its own page (one page here: an abort is
\* its end), the grouping of holes into batches (`send_batches`, `join_batch`), an answer redirected
\* away or vouched for by another origin (HOLE-TRUST), a part a hole fetched on its own that lands
\* first (`write` keeps the newer), the devtools events, `holeAnswered` and `holeBatchMissed`, a
\* server whose request ended before the stream began (it renders nothing and ends empty), a body
\* that ends with no done mark, and the order parcels go out in (each as it settles: the network
\* step takes them in the order they settle).
EXTENDS Prelude, Planted, Integers, Sequences

CONSTANTS MaxSlots

Slots == 1..MaxSlots
Kinds == {"stream", "error", "refused", "throws"}
Outcomes == {"sent", "none"}

\* The next slot after s, round.
After(s) == IF s = MaxSlots THEN 1 ELSE s + 1

\* cl: the client's batch ("sending": its request out, "reading", "ended"). why: how it ended
\* ("none", "done", "stall", "abort", "broke", "error", "refused", "throws"). rej: its promise
\* rejected. quiet: time passed past the deadline with no bytes. late: a part read after the batch
\* was given up was written. sv: the server's stream ("none", "streaming", "ended": the done mark
\* out, "cancelled"). rd: each call's render ("idle", "rendering", "sent": its parcel out, "none":
\* left out or failed, "dropped": settled after the stream was cancelled or ended). closed: a parcel
\* was written to the closed stream. wire: what the network holds on its way to the client (a slot's
\* parcel, or 0 for the done mark). part: each address's part ("promised", "landed", "missed",
\* "failed"). shown: what each address shows (0: nothing; s: slot s's answer). w: each joined
\* hole's wait ("waiting", "html", "own": asked on its own, "failed"). got: what a hole answered
\* "html" was given (0: empty).
VARIABLES cl, why, rej, quiet, late, sv, rd, closed, wire, part, shown, w, got

vars == <<cl, why, rej, quiet, late, sv, rd, closed, wire, part, shown, w, got>>

P == INSTANCE BatchStreamPromise

Init ==
    /\ cl = "sending"
    /\ why = "none"
    /\ rej = FALSE
    /\ quiet = FALSE
    /\ late = FALSE
    /\ sv = "none"
    /\ rd = [s \in Slots |-> "idle"]
    /\ closed = FALSE
    /\ wire = <<>>
    /\ part = [s \in Slots |-> "promised"]
    /\ shown = [s \in Slots |-> 0]
    /\ w = [s \in Slots |-> "waiting"]
    /\ got = [s \in Slots |-> 0]

\* The content written at t by the writes W (a set of <<address, content>>), or 0.
At(W, t) == IF \E p \in W : p[1] = t THEN (CHOOSE p \in W : p[1] = t)[2] ELSE 0

\* The writes W land (each at an address that shows nothing yet: a later one is older, and kept
\* out), and its part with it, and its hole is answered. With rel, every part still promised is
\* then missed (its hole asks on its own), or failed with err (its hole fails).
Moves(W, rel, err) ==
    LET lands(t) == shown[t] = 0 /\ At(W, t) # 0
        landed(t) == lands(t) /\ part[t] = "promised"
        frees(t) == rel /\ part[t] = "promised" /\ ~landed(t)
    IN /\ shown' = [t \in Slots |-> IF lands(t) THEN At(W, t) ELSE shown[t]]
       /\ part' = [t \in Slots |-> IF landed(t) THEN "landed"
                                   ELSE IF frees(t) THEN (IF err THEN "failed" ELSE "missed")
                                   ELSE part[t]]
       /\ w' = [t \in Slots |-> IF landed(t) THEN (IF Bug("hears_never") THEN w[t] ELSE "html")
                                ELSE IF frees(t)
                                     THEN (IF err THEN "failed"
                                           ELSE IF Bug("missed_empty") THEN "html" ELSE "own")
                                ELSE w[t]]
       /\ got' = [t \in Slots |-> IF landed(t) THEN At(W, t) ELSE got[t]]

\* The client's batch ends: it lets go of the body, and what the network holds is lost.
EndsAs(r) ==
    /\ cl' = "ended"
    /\ why' = r
    /\ wire' = <<>>

\* The page that sent the batch ends: the batch is called off.
Leaves ==
    /\ cl # "ended"
    /\ EndsAs("abort")
    /\ Moves({}, ~Bug("abort_strands"), FALSE)
    /\ UNCHANGED <<rej, quiet, late, sv, rd, closed>>

\* Time passes past the deadline with no bytes: the batch stalls (with sending_never_stalls, a
\* request whose answer has not come is waited for still; with late_written, the parcel the
\* network holds first is written as it ends).
Stall ==
    LET W == IF Bug("late_written") /\ wire # <<>> /\ Head(wire) # 0
             THEN {<<Head(wire), Head(wire)>>} ELSE {}
    IN
    /\ cl # "ended"
    /\ quiet' = TRUE
    /\ IF Bug("sending_never_stalls") /\ cl = "sending"
       THEN UNCHANGED <<cl, why, wire, part, shown, w, got, late>>
       ELSE /\ EndsAs("stall")
            /\ Moves(W, ~Bug("stall_strands"), FALSE)
            /\ late' = (W # {})
    /\ UNCHANGED <<rej, sv, rd, closed>>

\* The body breaks off as the client reads it (with broke_rejects, the batch's promise rejects).
Breaks ==
    /\ cl = "reading"
    /\ EndsAs("broke")
    /\ rej' = Bug("broke_rejects")
    /\ Moves({}, TRUE, FALSE)
    /\ UNCHANGED <<quiet, late, sv, rd, closed>>

App ==
    \/ Leaves
    \/ Stall
    \/ Breaks

\* The server answers the request: a stream (its calls start rendering), a server error or a 429 to
\* the whole batch (every part fails; with error_misses, each is missed), another refusal (every part
\* is missed; with refused_fails, each fails), or none (the request fails: every part is missed).
Answers(k) ==
    /\ cl = "sending"
    /\ IF k = "stream"
       THEN /\ cl' = "reading"
            /\ sv' = "streaming"
            /\ rd' = [s \in Slots |-> "rendering"]
            /\ UNCHANGED <<why, wire, part, shown, w, got>>
       ELSE /\ EndsAs(k)
            /\ Moves({}, TRUE, IF k = "error" THEN ~Bug("error_misses")
                               ELSE k = "refused" /\ Bug("refused_fails"))
            /\ UNCHANGED <<sv, rd>>
    /\ UNCHANGED <<rej, quiet, late, closed>>

\* The client reads what the network hands on first: the done mark ends the batch; a parcel is
\* written at its slot's address (with wrong_slot, at the next slot's; with no_len_frame, the first
\* slot's answer is framed plainly, so the parcel it forges for the next slot is written there too).
Reads ==
    LET h == Head(wire)
        W == IF Bug("wrong_slot") THEN {<<After(h), h>>}
             ELSE IF Bug("no_len_frame") /\ h = 1 THEN {<<1, 1>>, <<After(1), 1>>}
             ELSE {<<h, h>>}
    IN
    /\ cl = "reading"
    /\ wire # <<>>
    /\ IF h = 0
       THEN /\ EndsAs("done")
            /\ Moves({}, TRUE, FALSE)
       ELSE /\ wire' = Tail(wire)
            /\ Moves(W, FALSE, FALSE)
            /\ UNCHANGED <<cl, why>>
    /\ UNCHANGED <<rej, quiet, late, sv, rd, closed>>

\* Call s's render settles, with its answer or with none. While the stream is on, its parcel goes
\* out (lost if the client let go), and once no call renders, the done mark (with no_done_mark, it
\* never goes out; with done_early, it goes out at the first call that settles). After the stream
\* was cancelled or ended, it is dropped (with late_enqueued, written to the closed stream).
Settles(s, o) ==
    LET others == \E t \in Slots \ {s} : rd[t] = "rendering"
        done == ~others \/ Bug("done_early")
        out == IF o = "sent" /\ cl # "ended" THEN <<s>> ELSE <<>>
        mark == IF ~Bug("no_done_mark") /\ cl # "ended" THEN <<0>> ELSE <<>>
    IN
    /\ rd[s] = "rendering"
    /\ IF sv = "streaming"
       THEN /\ rd' = [rd EXCEPT ![s] = o]
            /\ wire' = wire \o out \o (IF done THEN mark ELSE <<>>)
            /\ sv' = IF done THEN "ended" ELSE sv
            /\ UNCHANGED closed
       ELSE /\ rd' = [rd EXCEPT ![s] = "dropped"]
            /\ closed' = (closed \/ (o = "sent" /\ Bug("late_enqueued")))
            /\ UNCHANGED <<wire, sv>>
    /\ UNCHANGED <<cl, why, rej, quiet, late, part, shown, w, got>>

\* The server hears the client let go of the body: its stream is cancelled.
Hears ==
    /\ sv = "streaming"
    /\ cl = "ended"
    /\ sv' = "cancelled"
    /\ UNCHANGED <<cl, why, rej, quiet, late, rd, closed, wire, part, shown, w, got>>

\* The client is owed its reads of what the network hands on, and busy while its batch is open or a
\* hole joined to a part still waits. The server is owed its answer to the request, its calls'
\* renders settling and hearing the body let go.
Owers == {"client", "server"}
Busy(o) ==
    IF o = "client" THEN P!Open(cl) \/ \E s \in Slots : P!Waits(w[s])
    ELSE cl = "sending" \/ sv = "streaming" \/ \E s \in Slots : rd[s] = "rendering"
OwedBy(o) ==
    \/ o = "client" /\ Reads
    \/ o = "server" /\ \E k \in Kinds : Answers(k)
    \/ o = "server" /\ \E s \in Slots, x \in Outcomes : Settles(s, x)
    \/ o = "server" /\ Hears

NeverRejects == P!NeverRejects(rej)
LetsGo == \A s \in Slots : P!LetsGo(P!Ended(cl), part[s] = "promised")
GivenUp == P!GivenUp(quiet, P!Ended(cl))
Answer == \A s \in Slots : P!Answer(w[s], got[s] = s, why = "error")
OwnSlot == \A s \in Slots : P!OwnSlot(shown[s] = 0, shown[s] = s)
LateDropped == P!LateDropped(late)
ClosedDropped == P!ClosedDropped(closed)
DoneLast == P!DoneLast(sv = "ended", \E s \in Slots : rd[s] = "rendering")
BatchSettles == P!Open(cl) ~> P!Ended(cl)
ReaderSettles == \A s \in Slots : P!Waits(w[s]) ~> P!Heard(w[s])
====

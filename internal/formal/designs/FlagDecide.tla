---- MODULE FlagDecide ----
\* A member decided per request chain (packages/flags/src/session.ts: the session, its memo and its
\* reads; packages/flags/src/decide.ts: `decide(q, s)`, the order of §5.3; packages/flags/src/
\* floor.ts; packages/flags/src/stored.ts; packages/flags/src/persist.ts and view.ts: `persist` and
\* `viewed`).
\*
\* One sticky experiment of two variants (control first), in a layer beside another member, under
\* an instance holdout, with a schedule. Its adapters, in order: `overrides()` and `carried()`
\* (local, always first), a vendor (remote, handles the experiment, so it is impure and kept by
\* record) and `stored()` (local). Chains come one after another (the next starts once the one
\* before it answered and its vendor call ended), each a visitor's: `k1` (in the member's lanes, held
\* once the holdout is on), `k2` (outside its lanes), or nobody; both split into the treatment. A chain
\* may start with its budget already spent (by reads before this member). Between chains the world may
\* change (the app's steps): the holdout is turned on, the schedule ends, the process loads the
\* other member's module, the browsers' stored entries are dropped. Only the first chain reads with an override in its URL (a variant, an
\* undeclared one, one the gate refuses) or under a hop that carries the control (a `forward`
\* chain, which never reads `og-exp`: the shell's overrides reach it carried, §16.1).
\*
\* A chain's first read decides: an override, a carried value, the schedule, then each adapter that
\* handles the member (the vendor, asked once with its timeout unless the budget is spent; the
\* stored entry the browser carries, unless the visitor is held), then the floor (nobody, holdout,
\* layer, split). While the vendor is out the read waits: the vendor (app code) answers a variant,
\* an undeclared one, nothing, throws, or hangs; its timeout's timer is owed and fires while it is
\* out, and an answer after it is dropped. Every read returns the memo and notes the member's vary,
\* with its value unless an override decided. The answer (the app's step) persists the entry when
\* `RECORD` says so, and, when it is a view, sends one exposure of what was read (a forward chain's
\* carried value is the root's to count).
\*
\* Not modelled: traits and `eligible` (the split stands for every floor step after the layer),
\* traffic and its salt (ExperimentFloor's), more than one member (a batch of several is BatchAsk's),
\* the persist's stamp and bounds (StoredAssignment's), a stranger chain (it decides with nobody and
\* persists nothing), `explain`, and the exposures' batches and retries (Outbox's).
EXTENDS Prelude, Planted

CONSTANTS Visitors, MaxReqs, MaxReads

NoOne == "nobody"
Who == Visitors \cup {NoOne}
Variants == P!Variants
Overrides == {"none", "treat", "typo", "blocked"}
Carries == {"none", "control"}
\* A forward chain never reads `og-exp`: the shell's overrides reach it as carried values.
Inputs == {oc \in Overrides \X Carries : oc[1] = "none" \/ oc[2] = "none"}
Outcomes == {"control", "treat", "typo", "nothing", "throws"}
None == [v |-> "none", by |-> "none"]
NoPrior == [who |-> "none", v |-> "none", world |-> <<FALSE, FALSE, FALSE>>]

\* started: chains so far. phase: the chain ("idle" before any, "open", "answered"). jar: each
\* browser's stored entry. hold, past, loaded: the holdout is on, the schedule ended, the process
\* loaded the other member. who, ovr, car, spent: what the chain reads with, and whether its budget
\* is spent. ent: the entry the chain carried. call: its vendor call ("none", "out", "late" once its
\* timeout fired, "hung", "ended"). timer: the call's timeout. asks: its vendor calls. kept: the
\* vendor's answer it keeps. waiting: its first read waits on the vendor. memo: what it decided and
\* by what. reads, got: its reads, and what the last answered. noted, valued: its notes of the vary,
\* and those with a value. outside: the entry changed outside the persist. wrote: what its persist
\* wrote. viewed: its answer was a view. sent, sentv: its exposures, and the last one's variant.
\* prior: the visitor, variant and world of the last chain the split decided, as it answered.
VARIABLES started, phase, jar, hold, past, loaded, who, ovr, car, spent, ent, call, timer, asks,
          kept, waiting, memo, reads, got, noted, valued, outside, wrote, viewed, sent, sentv, prior

vars == <<started, phase, jar, hold, past, loaded, who, ovr, car, spent, ent, call, timer, asks,
          kept, waiting, memo, reads, got, noted, valued, outside, wrote, viewed, sent, sentv, prior>>

P == INSTANCE FlagDecidePromise

Init ==
    /\ started = 0
    /\ phase = "idle"
    /\ jar = [w \in Who |-> "none"]
    /\ hold = FALSE
    /\ past = FALSE
    /\ loaded = FALSE
    /\ who = "none"
    /\ ovr = "none"
    /\ car = "none"
    /\ spent = FALSE
    /\ ent = "none"
    /\ call = "none"
    /\ timer = "none"
    /\ asks = 0
    /\ kept = "none"
    /\ waiting = FALSE
    /\ memo = None
    /\ reads = 0
    /\ got = "none"
    /\ noted = 0
    /\ valued = 0
    /\ outside = FALSE
    /\ wrote = "none"
    /\ viewed = FALSE
    /\ sent = 0
    /\ sentv = "none"
    /\ prior = NoPrior

Other(v) == IF v = "control" THEN "treat" ELSE "control"
\* k1 is in the member's lanes and is held once the holdout is on; k2 is outside its lanes.
Held(w) == w = "k1"
InLanes(w) == w # "k2"
World == <<hold, past, loaded>>

Nobody(w) == w = NoOne

\* The floor, as the declaration says it (no mechanism of the code's): which step decides, and its
\* value.
FloorBy(w) ==
    IF Nobody(w) THEN "no-identity"
    ELSE IF hold /\ Held(w) THEN "holdout"
    ELSE IF ~InLanes(w) THEN "layer"
    ELSE "weights"
FloorOf(w) == IF FloorBy(w) = "weights" THEN "treat" ELSE "control"

\* The floor the code runs (with nobody_split, nobody is hashed; with lanes_from_registry, the lanes
\* are drawn over the members the process loaded, so with the other one not loaded the member owns
\* every lane; with not_sticky, a later chain lands elsewhere).
Floor(w) ==
    IF Nobody(w) /\ Bug("nobody_split") THEN [v |-> "treat", by |-> "weights"]
    ELSE IF FloorBy(w) = "weights" \/ (FloorBy(w) = "layer" /\ Bug("lanes_from_registry") /\ ~loaded)
    THEN [v |-> IF Bug("not_sticky") /\ started > 1 THEN "control" ELSE "treat", by |-> "weights"]
    ELSE [v |-> FloorOf(w), by |-> FloorBy(w)]

\* The override a read honors, of o (with ungated, one the gate refuses too; with typo_invents, one
\* the member does not declare; with override_ignored, none).
Honored(o) ==
    IF Bug("override_ignored") THEN "none"
    ELSE IF o = "treat" \/ (o = "blocked" /\ Bug("ungated")) THEN "treat"
    ELSE IF o = "typo" /\ Bug("typo_invents") THEN "typo"
    ELSE "none"

\* What the vendor's answer a leaves (with typo_invents, an undeclared variant too).
Kept(a) ==
    IF a \in Variants THEN a
    ELSE IF a = "typo" /\ Bug("typo_invents") THEN "typo"
    ELSE "none"

\* The steps above the adapters: an override, a carried value, the schedule (with
\* vendor_over_carried, the carried value waits below the vendor; with stored_past_end, the schedule
\* waits below the stored entry).
Above(o, c) ==
    IF Honored(o) # "none" THEN [v |-> Honored(o), by |-> "override"]
    ELSE IF c = "control" /\ ~Bug("vendor_over_carried") THEN [v |-> "control", by |-> "carried"]
    ELSE IF past /\ ~Bug("stored_past_end") THEN [v |-> "control", by |-> "schedule"]
    ELSE None

\* The steps after the vendor answered a (kept): the vendor, the stored entry e of visitor w (never
\* for a held visitor, with stored_before_holdout even then; with stored_skipped_when_spent, not with
\* the budget spent), then the floor.
Below(a, w, c, e, s) ==
    IF a # "none" THEN [v |-> a, by |-> "adapter"]
    ELSE IF c = "control" THEN [v |-> "control", by |-> "carried"]
    ELSE IF e \in Variants /\ ~(hold /\ Held(w) /\ ~Bug("stored_before_holdout"))
            /\ ~(s /\ Bug("stored_skipped_when_spent"))
    THEN [v |-> e, by |-> "stored"]
    ELSE IF past THEN [v |-> "control", by |-> "schedule"]
    ELSE Floor(w)

\* An override decision is not recomputable (with override_keyed, it is noted with its value).
Recomputable(d) == d.by # "override" \/ Bug("override_keyed")

\* Whether `RECORD` writes the entry for decision d of a self chain: a sticky impure assignment, or
\* a vendor's or a stored answer, that differs from the entry carried.
Records(d, c, e) == c = "none" /\ d.by \in {"adapter", "stored", "weights"} /\ d.v # e

\* The chain's first read is decided d: it is noted, and (with recorded_at_read) written at once.
Decides(d) ==
    /\ memo' = d
    /\ waiting' = FALSE
    /\ reads' = reads + 1
    /\ got' = d.v
    /\ noted' = noted + 1
    /\ valued' = valued + (IF Recomputable(d) THEN 1 ELSE 0)
    /\ sent' = IF Bug("sends_each_read") THEN sent + 1 ELSE sent
    /\ sentv' = IF Bug("sends_each_read") THEN d.v ELSE sentv
    /\ IF Bug("recorded_at_read") /\ Records(d, car, ent)
       THEN jar' = [jar EXCEPT ![who] = d.v] /\ outside' = TRUE
       ELSE UNCHANGED <<jar, outside>>

\* The next chain starts, its budget spent or not, once the one before it answered and its vendor
\* call ended.
Starts(s) ==
    /\ started < MaxReqs
    /\ phase # "open"
    /\ call \notin {"out", "late"}
    /\ started' = started + 1
    /\ phase' = "open"
    /\ spent' = s
    /\ who' = "none"
    /\ ovr' = "none"
    /\ car' = "none"
    /\ ent' = "none"
    /\ call' = "none"
    /\ timer' = "none"
    /\ asks' = 0
    /\ kept' = "none"
    /\ waiting' = FALSE
    /\ memo' = None
    /\ reads' = 0
    /\ got' = "none"
    /\ noted' = 0
    /\ valued' = 0
    /\ outside' = FALSE
    /\ wrote' = "none"
    /\ viewed' = FALSE
    /\ sent' = 0
    /\ sentv' = "none"
    /\ UNCHANGED <<jar, hold, past, loaded, prior>>

\* The world changes between chains: the holdout turns on, the schedule ends, the process loads the
\* other member, or the stored entries are dropped (by `og-a`'s bound or age-out, StoredAssignment's).
\* What the chain before decided was decided in the old world: it is over.
Changes(what) ==
    /\ phase # "open"
    /\ phase' = "idle"
    /\ CASE what = "hold" -> ~hold /\ hold' = TRUE /\ UNCHANGED <<past, loaded, jar>>
         [] what = "past" -> ~past /\ past' = TRUE /\ UNCHANGED <<hold, loaded, jar>>
         [] what = "loaded" -> ~loaded /\ loaded' = TRUE /\ UNCHANGED <<hold, past, jar>>
         [] OTHER -> /\ \E w \in Who : jar[w] # "none"
                     /\ jar' = [w \in Who |-> "none"]
                     /\ UNCHANGED <<hold, past, loaded>>
    /\ UNCHANGED <<started, who, ovr, car, spent, ent, call, timer, asks, kept, waiting,
                   memo, reads, got, noted, valued, outside, wrote, viewed, sent, sentv, prior>>

\* The chain's first read, by visitor w, with override o and carried value c: it decides at once,
\* or asks the vendor and waits.
FirstRead(w, o, c) ==
    /\ phase = "open"
    /\ reads = 0
    /\ ~waiting
    /\ started = 1 \/ (o = "none" /\ c = "none")
    /\ who' = w
    /\ ovr' = o
    /\ car' = c
    /\ ent' = jar[w]
    /\ LET a == Above(o, c) IN
       IF a # None
       THEN /\ Decides(a)
            /\ UNCHANGED <<call, timer, asks>>
       ELSE IF ~spent
       THEN /\ call' = "out"
            /\ timer' = "set"
            /\ asks' = 1
            /\ waiting' = TRUE
            /\ UNCHANGED <<jar, memo, reads, got, noted, valued, outside, sent, sentv>>
       ELSE /\ Decides(Below("none", w, c, jar[w], spent))
            /\ UNCHANGED <<call, timer, asks>>
    /\ UNCHANGED <<started, phase, hold, past, loaded, spent, kept, wrote, viewed, prior>>

\* A later read returns the memo and notes the vary again (with decides_again, it decides anew from
\* what is kept; with notes_first_only, it notes nothing; with second_asks_again, it asks the vendor
\* again).
ReadsAgain ==
    LET d == IF Bug("decides_again") THEN Below("none", who, car, jar[who], spent) ELSE memo IN
    /\ phase = "open"
    /\ reads > 0
    /\ reads < MaxReads
    /\ reads' = reads + 1
    /\ got' = IF memo.by \in {"override", "carried"} THEN memo.v ELSE d.v
    /\ noted' = IF Bug("notes_first_only") THEN noted ELSE noted + 1
    /\ valued' = IF Bug("notes_first_only") \/ ~Recomputable(memo) THEN valued ELSE valued + 1
    /\ asks' = IF Bug("second_asks_again") /\ ~spent THEN asks + 1 ELSE asks
    /\ sent' = IF Bug("sends_each_read") THEN sent + 1 ELSE sent
    /\ UNCHANGED <<started, phase, jar, hold, past, loaded, who, ovr, car, spent, ent, call, timer,
                   kept, waiting, memo, outside, wrote, viewed, sentv, prior>>

\* The chain answers, a view or not: its persist writes the entry `RECORD` keeps (with
\* records_kept_out, a holdout's or a layer's control too), and a view sends one exposure of what
\* was read (with override_unsent, none for an override; a forward chain's carried value is the
\* root's).
Answers(view) ==
    LET rec == Records(memo, car, ent) \/ (Bug("records_kept_out") /\ memo.by \in {"holdout", "layer"} /\ memo.v # ent)
        counts == view /\ reads > 0 /\ ~(car = "control" /\ memo.by = "carried")
                  /\ ~(memo.by = "override" /\ Bug("override_unsent")) IN
    /\ phase = "open"
    /\ ~waiting
    /\ phase' = "answered"
    /\ wrote' = IF rec /\ ~outside THEN memo.v ELSE "none"
    /\ jar' = IF rec /\ ~outside THEN [jar EXCEPT ![who] = memo.v] ELSE jar
    /\ viewed' = view
    /\ sent' = sent + (IF counts THEN 1 ELSE 0)
    /\ sentv' = IF counts THEN memo.v ELSE sentv
    /\ prior' = IF memo.by = "weights" THEN [who |-> who, v |-> memo.v, world |-> World] ELSE prior
    /\ UNCHANGED <<started, hold, past, loaded, who, ovr, car, spent, ent, call, timer, asks, kept,
                   waiting, memo, reads, got, noted, valued, outside>>

App ==
    \/ \E s \in BOOLEAN : Starts(s)
    \/ \E what \in {"hold", "past", "loaded", "dropped"} : Changes(what)
    \/ \E w \in Who, oc \in Inputs : FirstRead(w, oc[1], oc[2])
    \/ ReadsAgain
    \/ \E view \in BOOLEAN : Answers(view)

\* The vendor answers a (app code returns or throws). In time, the read is decided from what it
\* keeps (with failure_hangs, a throw leaves the read waiting for ever); past the timeout, it is
\* dropped (with late_applies, kept).
VendorAnswers(a) ==
    /\ call \in {"out", "late"}
    /\ call' = "ended"
    /\ IF call = "out"
       THEN /\ timer' = "cleared"
            /\ kept' = Kept(a)
            /\ IF a = "throws" /\ Bug("failure_hangs")
               THEN UNCHANGED <<jar, waiting, memo, reads, got, noted, valued, outside, sent, sentv>>
               ELSE Decides(Below(Kept(a), who, car, ent, spent))
       ELSE /\ kept' = IF Bug("late_applies") THEN Kept(a) ELSE kept
            /\ UNCHANGED <<timer, jar, waiting, memo, reads, got, noted, valued, outside, sent, sentv>>
    /\ UNCHANGED <<started, phase, hold, past, loaded, who, ovr, car, spent, ent, asks, wrote,
                   viewed, prior>>

\* The vendor never answers.
VendorHangs ==
    /\ call \in {"out", "late"}
    /\ call' = "hung"
    /\ UNCHANGED <<started, phase, jar, hold, past, loaded, who, ovr, car, spent, ent, timer, asks,
                   kept, waiting, memo, reads, got, noted, valued, outside, wrote, viewed, sent,
                   sentv, prior>>

\* The vendor's timeout fires while it is out: the call is let run, and the read goes on down the
\* order with no answer (with deadline_never_fires, the timer never fires).
TimesOut ==
    /\ timer = "set"
    /\ ~Bug("deadline_never_fires")
    /\ timer' = "fired"
    /\ call' = IF call = "out" THEN "late" ELSE call
    /\ IF waiting THEN Decides(Below("none", who, car, ent, spent))
       ELSE UNCHANGED <<jar, waiting, memo, reads, got, noted, valued, outside, sent, sentv>>
    /\ UNCHANGED <<started, phase, hold, past, loaded, who, ovr, car, spent, ent, asks, kept, wrote,
                   viewed, prior>>

\* What is owed: the vendor's call ends (it answers or hangs) and the read waiting on it is decided;
\* the timeout's timer fires while set.
Owers == {"vendor", "timer"}
Timers == {"timer"}
Busy(o) ==
    IF o = "vendor" THEN call \in {"out", "late"} \/ waiting
    ELSE timer = "set"
OwedBy(o) ==
    \/ o = "vendor" /\ \E a \in Outcomes : VendorAnswers(a)
    \/ o = "vendor" /\ VendorHangs
    \/ o = "timer" /\ TimesOut

\* The chain read the member, and its world has not changed since.
Read == reads > 0 /\ phase # "idle"
\* Whether something above the holdout and the schedule decided: an override or a carried value.
Overridden == memo.by \in {"override", "carried"}

FirstAnswerWins ==
    P!FirstAnswerWins(Read, memo.v,
                      P!Chain(IF ovr = "treat" THEN "treat" ELSE "none", car, ~past, kept, ent,
                              hold /\ Held(who), FloorOf(who)))
DeclaredOnly == P!DeclaredOnly(Read, memo.v)
Sticky ==
    P!Sticky(prior.who # "none" /\ memo.by = "weights",
             prior.who = who /\ prior.world = World, prior.v, memo.v)
NoIdNoSplit == P!NoIdNoSplit(Read /\ Nobody(who) /\ ~Overridden /\ kept = "none" /\ ent = "none", memo.v)
DecidesOnce == P!DecidesOnce(Read, got, memo.v)
AskedOnce == P!AskedOnce(asks, spent)
LocalNeverSkipped ==
    P!LocalNeverSkipped(Read /\ spent /\ ~Overridden /\ ~past /\ ent \in P!Variants /\ ~(hold /\ Held(who)),
                        memo.v, ent)
FallsBack == P!FallsBack(timer = "fired", kept)
NotedWithValue == P!NotedWithValue(reads, noted, valued, memo.by # "override")
PersistedAtAnswer ==
    P!PersistedAtAnswer(outside, wrote, phase # "open" /\ Records(memo, car, ent), memo.v)
SentOnce ==
    P!SentOnce(viewed /\ reads > 0 /\ ~(car = "control" /\ memo.by = "carried"), sent, sentv, memo.v)
LaneIndependentOfLoadOrder ==
    P!LaneIndependentOfLoadOrder(Read /\ ~InLanes(who),
                                 memo.by \notin {"override", "carried", "adapter", "stored"}, memo.v)
HoldoutWins ==
    P!HoldoutWins(Read /\ hold /\ Held(who), memo.by \in {"override", "carried", "adapter"}, memo.v)
ScheduleWins == P!ScheduleWins(Read /\ past, Overridden, memo.v)
DecisionComes == ~P!Decided(waiting) ~> P!Decided(waiting)
====

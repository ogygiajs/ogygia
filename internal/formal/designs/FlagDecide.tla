---- MODULE FlagDecide ----
\* A feature flag decided per request (packages/flags/src/index.ts: flag(), prime_flags and the
\* source's health in source-health.ts), with a decision source set (`decide({ source })`) and an
\* override gate of the app's. One flag, weighted over two variants (control first). Requests come one
\* after another: the next starts once the one before it is primed and its source and its second
\* prime are done, and only what the docs carry from one request to the next is kept of it (its
\* visitor and answer when its native rule decided it, the failing streak, `flags_source_unprimed`).
\*
\* A request is primed once by the plugin (the source asked over the flag, with a deadline), may be
\* primed a second time (that prime waits on the first), and is read: before priming (a handle ahead
\* of ogygia.handle()) or once a prime of it returned. Its first read fixes what it reads with: the
\* visitor (one in each bucket, or nobody), an override in its URL (a variant, an undeclared one, or
\* one the gate refuses) and a carried claim (the control, or none); a later request reads with
\* neither, as the first already reads with each. A later read of a request reads alike.
\*
\* The source is app code: it answers a variant, an undeclared one (it stands for a source that
\* decides nothing: both leave the flag to its rule), throws, or hangs. The deadline's timer is owed:
\* it fires while the source is out, and the request falls to the native rule. A source that answers
\* after the deadline is not cancelled; what it says is dropped. Each failure is said
\* (`flags_source_failed`) once per failing streak, and a request served ends the streak. A first read
\* before priming says `flags_source_unprimed`, once for the process (`unprimed` counts what is
\* said: at most one per request, since only a request's first read says it).
\*
\* Each visitor's native bucket is the hash of the flag and its id: one visitor lands in each bucket,
\* and nobody gets the control. Each first read marks, records and sends one exposure; every read
\* marks.
\*
\* Not modelled: layers and targeting functions (the native rule stands for both), `.value(c)` (it
\* reads the source's payload, not the decision), more than one flag (a source answers each alike),
\* a read while the source is being asked (the plugin awaits it above every read), `decide()` called
\* again (a new source starts with no streak), primes of two requests at once (each request keeps its
\* own; the failing streak across them is not checked: the code keeps each request's own failures,
\* tested in packages/flags/test/source-failed.test.ts), the exposure queue's batches and retries
\* (Outbox), the render cache that a read's mark keeps per visitor (RenderCache), a browser bundle (no request, no source, no exposure: the
\* BROWSER branches fold), the visitor's id from carried claims or the `og-vid` cookie (the read's
\* visitor stands for each), the source answering for a name no flag has (the docs say it is
\* ignored: the code asks only for registered flags and keeps only those), and the source running
\* "whenever at least one flag is registered" (the design has one flag always, so the
\* `_registry.size === 0` branch of `prime_flags`, which primes with nothing asked, is not walked).
EXTENDS Prelude, Planted

CONSTANTS Visitors, MaxReqs, MaxReads

NoOne == "nobody"
Who == Visitors \cup {NoOne}
Variants == P!Variants
Overrides == {"none", "treat", "typo", "blocked"}
Carries == {"none", "control"}
Outcomes == {"control", "treat", "typo", "throws"}
Nothing == <<"none", "none">>

\* started: how many requests started; the rest is the one started last. phase: the request as the
\* app sees it ("idle" before any, "new" before priming, "priming", "primed" once the plugin's prime
\* returned). who, ovr, car: what its reads read with. map: its prime record ("unset", "priming", or
\* what it keeps of the source: "empty", a variant). call: its source call ("none", "out", "late"
\* once the deadline passed it, "hung", "ended"). timer: its deadline ("none", "set", "fired",
\* "cleared"). second: a second prime ("none", "waiting", "returned"). asks: its source calls. memo:
\* what it decided; early: its first read came before priming. reads: its reads; got: what the last
\* one answered. sent, sentv: its exposures, and the last one's variant. marks: its reads marked per
\* visitor. recorded: the decision it records. gates: the gate's calls. prior: the visitor and answer
\* of a request before it that its native rule decided. held: a failure said and its streak not
\* ended. open, streaks: the streak as the docs count it (a ghost). said: each failure said, by
\* request and kind. unprimed: `flags_source_unprimed` said. anyearly: some request read early.
VARIABLES started, phase, who, ovr, car, map, call, timer, second, asks, memo, early, reads, got,
          sent, sentv, marks, recorded, gates, prior, held, open, streaks, said, unprimed, anyearly

vars == <<started, phase, who, ovr, car, map, call, timer, second, asks, memo, early, reads, got,
          sent, sentv, marks, recorded, gates, prior, held, open, streaks, said, unprimed, anyearly>>

P == INSTANCE FlagDecidePromise

\* A request's own state as it starts.
Fresh ==
    /\ who' = "none"
    /\ ovr' = "none"
    /\ car' = "none"
    /\ map' = "unset"
    /\ call' = "none"
    /\ timer' = "none"
    /\ second' = "none"
    /\ asks' = 0
    /\ memo' = "none"
    /\ early' = FALSE
    /\ reads' = 0
    /\ got' = "none"
    /\ sent' = 0
    /\ sentv' = "none"
    /\ marks' = 0
    /\ recorded' = "none"
    /\ gates' = 0

Init ==
    /\ started = 0
    /\ phase = "idle"
    /\ who = "none"
    /\ ovr = "none"
    /\ car = "none"
    /\ map = "unset"
    /\ call = "none"
    /\ timer = "none"
    /\ second = "none"
    /\ asks = 0
    /\ memo = "none"
    /\ early = FALSE
    /\ reads = 0
    /\ got = "none"
    /\ sent = 0
    /\ sentv = "none"
    /\ marks = 0
    /\ recorded = "none"
    /\ gates = 0
    /\ prior = Nothing
    /\ held = FALSE
    /\ open = FALSE
    /\ streaks = 0
    /\ said = <<>>
    /\ unprimed = 0
    /\ anyearly = FALSE

Other(v) == IF v = "control" THEN "treat" ELSE "control"

\* Each visitor's bucket: "vt" lands in the treatment, "vc" in the control; nobody gets the control.
Bucket(v) == IF v = "vt" THEN "treat" ELSE "control"
NativeOf(v) == IF v = NoOne THEN "control" ELSE Bucket(v)

\* The native rule for visitor v (with nobody_split, nobody is hashed too; with not_sticky, a later
\* request lands elsewhere).
Native(v) ==
    IF v = NoOne /\ Bug("nobody_split") THEN "treat"
    ELSE IF v # NoOne /\ Bug("not_sticky") /\ started > 1 THEN Other(NativeOf(v))
    ELSE NativeOf(v)

\* The override a read honors, of o (with ungated, one the gate refuses too; with typo_invents, one
\* the flag does not declare).
Honored(o) ==
    IF o = "treat" \/ (o = "blocked" /\ Bug("ungated")) THEN "treat"
    ELSE IF o = "typo" /\ Bug("typo_invents") THEN "typo"
    ELSE "none"

\* What a read decides now, reading with v, o and c.
Decide(v, o, c) ==
    LET ov == IF Bug("override_ignored") THEN "none" ELSE Honored(o)
        src == IF map \in Variants \cup {"typo"} THEN map ELSE "none"
    IN IF ov # "none" THEN ov
       ELSE IF c = "control" /\ ~Bug("source_over_carried") THEN "control"
       ELSE IF src # "none" THEN src
       ELSE IF c = "control" THEN "control"
       ELSE Native(v)

\* What the source's answer a leaves on the request (with typo_invents, an undeclared variant too).
Kept(a) ==
    IF a \in Variants THEN a
    ELSE IF a = "typo" /\ Bug("typo_invents") THEN "typo"
    ELSE "empty"

\* The request's source failed (kind "threw" or "timeout"): said unless its streak was (with
\* said_each_failure, always; with timeout_unsaid, a deadline never is).
Fail(kind) ==
    LET says == (~held \/ Bug("said_each_failure")) /\ ~(kind = "timeout" /\ Bug("timeout_unsaid"))
    IN
    /\ held' = (held \/ says)
    /\ said' = IF says THEN Append(said, <<started, kind>>) ELSE said
    /\ open' = TRUE
    /\ streaks' = IF open THEN streaks ELSE streaks + 1

\* The request was served: its streak ends.
Served ==
    /\ held' = FALSE
    /\ open' = FALSE
    /\ UNCHANGED <<streaks, said>>

\* The request was decided by the native rule: nothing above it answered.
ByNative == memo # "none" /\ ovr # "treat" /\ car = "none" /\ (early \/ map \notin Variants)

\* The next request starts, once the one before it is done.
Starts ==
    /\ started < MaxReqs
    /\ started = 0 \/ (phase = "primed" /\ call \notin {"out", "late"} /\ second # "waiting")
    /\ started' = started + 1
    /\ phase' = "new"
    /\ Fresh
    /\ prior' = IF started > 0 /\ ByNative THEN <<who, memo>> ELSE prior
    /\ UNCHANGED <<held, open, streaks, said, unprimed, anyearly>>

\* The plugin primes the request: its source is asked, with the deadline's timer.
Primes ==
    /\ phase = "new"
    /\ phase' = "priming"
    /\ map' = "priming"
    /\ call' = "out"
    /\ timer' = "set"
    /\ asks' = asks + 1
    /\ UNCHANGED <<started, who, ovr, car, second, memo, early, reads, got, sent, sentv, marks,
                   recorded, gates, prior, held, open, streaks, said, unprimed, anyearly>>

\* The request is primed a second time: it waits on the first (with second_returns_early, it
\* returns at once; with second_asks_again, it asks the source again).
PrimesAgain ==
    /\ phase \in {"priming", "primed"}
    /\ second = "none"
    /\ second' = IF map = "priming" /\ ~Bug("second_returns_early") THEN "waiting" ELSE "returned"
    /\ asks' = IF Bug("second_asks_again") THEN asks + 1 ELSE asks
    /\ UNCHANGED <<started, phase, who, ovr, car, map, call, timer, memo, early, reads, got, sent,
                   sentv, marks, recorded, gates, prior, held, open, streaks, said, unprimed,
                   anyearly>>

\* The request is read, with visitor v, override o and carried claim c.
Reads(v, o, c) ==
    LET first == reads = 0
        d == Decide(v, o, c)
        tier == Honored(o) # "none" \/ c = "control"
    IN
    /\ phase \in {"new", "primed"} \/ second = "returned"
    /\ first \/ (who = v /\ ovr = o /\ car = c)
    /\ started = 1 \/ (o = "none" /\ c = "none")
    /\ reads < MaxReads
    /\ reads' = reads + 1
    /\ marks' = IF first \/ ~Bug("marks_first_only") THEN marks + 1 ELSE marks
    /\ IF first
       THEN /\ who' = v
            /\ ovr' = o
            /\ car' = c
            /\ memo' = d
            /\ got' = d
            /\ early' = (phase = "new")
            /\ anyearly' = (anyearly \/ phase = "new")
            /\ sent' = IF Honored(o) # "none" /\ Bug("override_unsent") THEN 0 ELSE 1
            /\ sentv' = d
            /\ recorded' = IF Bug("records_native") THEN Native(v) ELSE d
            /\ gates' = 1
            /\ unprimed' = IF phase = "new" /\ ~(tier /\ Bug("unprimed_only_at_source"))
                           THEN (IF unprimed = 0 \/ Bug("said_each_early")
                                 THEN unprimed + 1 ELSE unprimed)
                           ELSE unprimed
       ELSE /\ got' = IF Bug("decides_again") THEN d ELSE memo
            /\ sent' = IF Bug("sends_each_read") THEN sent + 1 ELSE sent
            /\ gates' = IF Bug("gate_each_read") THEN gates + 1 ELSE gates
            /\ UNCHANGED <<who, ovr, car, memo, early, anyearly, sentv, recorded, unprimed>>
    /\ UNCHANGED <<started, phase, map, call, timer, second, asks, prior, held, open, streaks,
                   said>>

App ==
    \/ Starts
    \/ Primes
    \/ PrimesAgain
    \/ \E v \in Who, o \in Overrides, c \in Carries : Reads(v, o, c)

\* The source answers a (app code returns or throws). In time, the request keeps what it decided and
\* is primed (with failure_hangs, a throw leaves it priming for ever); past the deadline, it is
\* dropped (with late_applies, an answer is kept over the fallback).
Answers(a) ==
    /\ call \in {"out", "late"}
    /\ call' = "ended"
    /\ IF call = "out"
       THEN /\ timer' = "cleared"
            /\ IF a = "throws" /\ Bug("failure_hangs")
               THEN UNCHANGED <<phase, map>>
               ELSE /\ phase' = "primed"
                    /\ map' = Kept(a)
            /\ IF a = "throws" THEN Fail("threw") ELSE Served
       ELSE /\ map' = IF Bug("late_applies") /\ a # "throws" THEN Kept(a) ELSE map
            /\ UNCHANGED <<phase, timer, held, open, streaks, said>>
    /\ UNCHANGED <<started, who, ovr, car, second, asks, memo, early, reads, got, sent, sentv,
                   marks, recorded, gates, prior, unprimed, anyearly>>

\* The source never answers.
Hangs ==
    /\ call \in {"out", "late"}
    /\ call' = "hung"
    /\ UNCHANGED <<started, phase, who, ovr, car, map, timer, second, asks, memo, early, reads, got,
                   sent, sentv, marks, recorded, gates, prior, held, open, streaks, said, unprimed,
                   anyearly>>

\* The deadline passes: the source still out is let run, and the request falls to the native rule,
\* primed, and its failure is said (with deadline_never_fires, the timer never fires).
Fires ==
    /\ timer = "set"
    /\ ~Bug("deadline_never_fires")
    /\ timer' = "fired"
    /\ call' = IF call = "out" THEN "late" ELSE call
    /\ phase' = "primed"
    /\ map' = "empty"
    /\ Fail("timeout")
    /\ UNCHANGED <<started, who, ovr, car, second, asks, memo, early, reads, got, sent, sentv, marks,
                   recorded, gates, prior, unprimed, anyearly>>

\* The second prime returns, once the first is done.
Returns ==
    /\ second = "waiting"
    /\ map # "priming"
    /\ second' = "returned"
    /\ UNCHANGED <<started, phase, who, ovr, car, map, call, timer, asks, memo, early, reads, got,
                   sent, sentv, marks, recorded, gates, prior, held, open, streaks, said, unprimed,
                   anyearly>>

\* What is owed: the source call ends (answers or hangs), the deadline's timer fires while set, and
\* the prime returns.
Owers == {"source", "timer", "prime"}
Timers == {"timer"}
Busy(o) ==
    IF o = "source" THEN call \in {"out", "late"}
    ELSE IF o = "timer" THEN timer = "set"
    ELSE P!Priming(map) \/ second = "waiting"
OwedBy(o) ==
    \/ o = "source" /\ \E a \in Outcomes : Answers(a)
    \/ o = "source" /\ Hangs
    \/ o = "timer" /\ Fires
    \/ o = "prime" /\ Returns

Read == reads > 0
\* The source's answer the request's read is owed: none before priming, else what it kept.
SourceFor == IF early THEN "none" ELSE map

FirstAnswerWins ==
    P!FirstAnswerWins(Read /\ (early \/ P!Primed(map)), memo,
                      P!Chain(IF ovr = "treat" THEN "treat" ELSE "none", car, SourceFor,
                              NativeOf(who)))
DeclaredOnly == P!DeclaredOnly(Read, memo)
Sticky == P!Sticky(prior # Nothing /\ ByNative, prior[1] = who, prior[2], memo)
NoIdNoSplit == P!NoIdNoSplit(ByNative /\ who = NoOne, memo)
DecidesOnce == P!DecidesOnce(Read, got, memo)
AskedOnce == P!AskedOnce(asks)
FallsBack == P!FallsBack(timer = "fired", map)
OncePerStreak == P!OncePerStreak(Len(said), streaks)
UnprimedSaid == P!UnprimedSaid(anyearly, unprimed)
Marked == P!Marked(reads, marks)
Recorded == P!Recorded(Read, recorded, memo)
SentOnce == P!SentOnce(Read, sent, sentv, memo)
GatedOnce == P!GatedOnce(Read, gates)
PrimeReturns == P!Priming(map) ~> P!Primed(map)
====

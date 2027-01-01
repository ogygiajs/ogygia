---- MODULE Policy ----
\* Work run under a policy (packages/machine/src/policy.ts: under_policy, backoffAfter), on one
\* clock of whole ticks. The first try goes out as the run starts. A try out comes back with an
\* answer or a failure (the app's work, which the run waits on), and time may pass while it is out.
\* A failure with tries left and time left waits the policy's wait after that try, on a timer of
\* its own (none for a wait of 0: the next try goes out at once), then tries again. Past the last
\* try the run throws the last try's error; a wait that would end at or past the deadline ends the
\* run out of time at once. The deadline's timer, set as the run starts, ends the run out of time
\* and aborts the try out; the caller's signal ends it with STALE, at any time. Every try shares the
\* run's signal, which aborts once the run ends. Jitter is 0 and the backoff is a list.
EXTENDS Prelude, Planted

CONSTANTS Attempts, FirstWait, LastWait, Deadline

VARIABLES now, tries, phase, due, failed_at, answer, landed, left, fired, aborted

vars == <<now, tries, phase, due, failed_at, answer, landed, left, fired, aborted>>

P == INSTANCE PolicyPromise

\* The policy's backoff, in ticks: a list of two waits, the last repeating.
Backoff == <<FirstWait, LastWait>>

Init ==
    /\ now = 0
    /\ tries = 1
    /\ phase = "trying"
    /\ due = 0
    /\ failed_at = 0
    /\ answer = "none"
    /\ landed = FALSE
    /\ left = FALSE
    /\ fired = FALSE
    /\ aborted = FALSE

\* The run ends with `a`: its signal aborts and no timer of its stays.
Ends(a) ==
    /\ phase' = "done"
    /\ answer' = a
    /\ aborted' = TRUE
    /\ due' = 0

\* Time passes while a try is out, short of the deadline.
Tick ==
    /\ phase = "trying" /\ now + 1 < Deadline
    /\ now' = now + 1
    /\ UNCHANGED <<tries, phase, due, failed_at, answer, landed, left, fired, aborted>>

\* The deadline comes: its timer ends the run out of time, aborting the try out.
DeadlineComes ==
    /\ ~fired /\ (phase = "trying" \/ (phase = "waiting" /\ due >= Deadline))
    /\ now' = Deadline
    /\ fired' = TRUE
    /\ IF Bug("deadline_keeps_try") THEN UNCHANGED <<phase, answer, aborted, due>>
       ELSE Ends("timeout")
    /\ UNCHANGED <<tries, failed_at, landed, left>>

\* The caller's signal aborts.
Leaves ==
    /\ phase # "done"
    /\ left' = TRUE
    /\ IF Bug("leave_waits") /\ phase = "waiting" THEN UNCHANGED <<phase, answer, aborted, due>>
       ELSE Ends(IF Bug("leave_times_out") THEN "timeout" ELSE "stale")
    /\ UNCHANGED <<now, tries, failed_at, landed, fired>>

App ==
    \/ Tick
    \/ DeadlineComes
    \/ Leaves

\* The wait after try n, as the run reads it.
WaitAfter(n) ==
    IF Bug("wait_next_slot") THEN P!Wait(Backoff, n + 1)
    ELSE IF Bug("last_wait_zero") /\ n > Len(Backoff) THEN 0
    ELSE P!Wait(Backoff, n)

\* The try out comes back with an answer.
TryAnswers ==
    /\ phase = "trying"
    /\ landed' = TRUE
    /\ Ends("value")
    /\ UNCHANGED <<now, tries, failed_at, left, fired>>

\* The try out fails: the run throws, or waits, or tries again at once.
TryFails ==
    /\ phase = "trying"
    /\ LET w == WaitAfter(tries) IN
       IF tries >= Attempts /\ ~(Bug("one_more_try") /\ tries = Attempts)
       THEN Ends(IF Bug("last_fail_unanswered") THEN "none" ELSE "error")
            /\ UNCHANGED <<tries, failed_at>>
       ELSE IF now + w >= Deadline /\ ~Bug("no_early_out")
       THEN Ends(IF Bug("error_at_deadline") THEN "error" ELSE "timeout")
            /\ UNCHANGED <<tries, failed_at>>
       ELSE IF w = 0
       THEN /\ tries' = tries + 1
            /\ failed_at' = now
            /\ UNCHANGED <<phase, due, answer, aborted>>
       ELSE /\ phase' = "waiting"
            /\ due' = now + w
            /\ failed_at' = now
            /\ UNCHANGED <<tries, answer, aborted>>
    /\ UNCHANGED <<now, landed, left, fired>>

\* The wait's timer fires: the next try goes out.
WaitEnds ==
    /\ phase = "waiting" /\ ~Bug("wait_never_ends")
    /\ now' = due
    /\ tries' = tries + 1
    /\ phase' = "trying"
    /\ due' = 0
    /\ UNCHANGED <<failed_at, answer, landed, left, fired, aborted>>

\* What the run owes: each try it sends comes back, each wait it starts ends, and it answers.
Owers == {"run"}
Busy(o) == answer = "none"
OwedBy(o) == TryAnswers \/ TryFails \/ WaitEnds

Starts == tries' > tries

WaitBefore == [][Starts => P!WaitedBefore(now' - failed_at', Backoff, tries)]_vars

TriesCapped == P!AtMost(tries, Attempts)

NoneAfterDeadline == [][Starts => P!BeforeDeadline(now', Deadline)]_vars

TryAborted == P!Aborted(aborted, left \/ now >= Deadline)

LeftStale == P!LeftStale(left, answer)

Answers ==
    [][(answer = "none" /\ answer' # "none")
        => P!Answer(answer', landed', tries = Attempts, left',
                    fired' \/ now + P!Wait(Backoff, tries) >= Deadline)]_vars

Answered == ~P!Settled(answer) ~> P!Settled(answer)
====

---- MODULE FlagDecidePromise ----
\* What a feature flag owes the requests that read it, from the flags docs
\* (apps/docs/src/content/docs/15-flags), with no mechanism. A request is primed (its decision
\* source asked, once), and read: each read answers the flag's variant for that request.
EXTENDS Prelude

\* The flag's variants: control first.
Variants == {"control", "treat"}

\* Decision order: "Each read resolves in this order, and the first answer wins": an override, then
\* carried claims, then the source, then the native rule. "A source's answer sits above the native
\* rule ... and below an override and carried claims". An override counts only where the gate
\* allows it ("a function of the request context that returns true for requests that may override").
\* "A variant the flag doesn't declare is ignored, and the flag decides as if there were no override,
\* so a typo never invents a bucket." "A variant the flag doesn't declare is ignored, and so is a name
\* no flag has, so a typo at the vendor can't invent a bucket."
Declared(v) == v \in Variants
Chain(override, carried, source, native) ==
    IF Declared(override) THEN override
    ELSE IF Declared(carried) THEN carried
    ELSE IF Declared(source) THEN source
    ELSE native
FirstAnswerWins(decided, got, chain) == decided => got = chain
DeclaredOnly(decided, got) == decided => Declared(got)

\* "The same visitor lands in the same bucket on every request and every server". Two requests of
\* one visitor that the native rule decided answer alike.
Sticky(both_native, same_visitor, a, b) == (both_native /\ same_visitor) => a = b

\* "A visitor with no id gets the control of every weighted flag and off from every rollout, even a
\* rollout at 100."
NoIdNoSplit(native_nobody, got) == native_nobody => got = "control"

\* "A flag decides once per request: the first read computes the answer, and every later read in the
\* same request returns it." "A flag read before priming, in a handle earlier in sequence(), is
\* decided without the source and stays decided for the rest of that request".
DecidesOnce(read, got, first) == read => got = first

\* "keeps the answer on the request. That's priming. Every flag read afterwards is synchronous." "A
\* request primed twice runs the source once". A request asks its source at most once.
AskedOnce(asks) == asks <= 1

\* "A request waits at most 1 second for its source." A request being primed is primed.
Priming(m) == m = "priming"
Primed(m) == m \notin {"unset", "priming"}

\* "A source that hasn't answered by then leaves every flag on its native rule for that request"
\* "Its work isn't cancelled." "A source that throws or rejects never takes the request down: every
\* flag falls back to its native rule for that request". A request whose source failed keeps no
\* answer of it.
FallsBack(failed, answer) == failed => answer = "empty"

\* "It says so once per failing streak, and again only after a request the source served without a
\* failure, so a source that stays down doesn't fill the log." A streak is failures with no request
\* served between them; each is said once.
OncePerStreak(said, streaks) == said = streaks

\* "It also says flags_source_unprimed" "only once per process, so later requests show nothing."
\* Said once for the process, from the first read before priming.
UnprimedSaid(read_early, said) == said = IF read_early THEN 1 ELSE 0

\* "That first read also does three things you don't see: it marks the render as belonging to one
\* visitor" ... "records the decision for" ... "Later reads in the same request repeat the mark, and
\* record and send nothing more." "A flag sends one event per request, on its first read, whatever
\* decided it". "The gate runs once per flag per request, on that flag's first read, with the
\* context the flag was read with".
Marked(reads, marks) == marks = reads
Recorded(read, recorded, got) == recorded = IF read THEN got ELSE "none"
SentOnce(read, sent, variant, got) ==
    /\ sent = IF read THEN 1 ELSE 0
    /\ read => variant = got
GatedOnce(read, gates) == gates = IF read THEN 1 ELSE 0
====

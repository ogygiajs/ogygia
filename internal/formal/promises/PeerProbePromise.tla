---- MODULE PeerProbePromise ----
\* What `probePeer` owes the script that calls it, from its JSDoc and the JSDoc of `PeerProbe`
\* (packages/federation/src/tools.ts) and AGENTS.md, with no mechanism. A probe asks a peer's origin
\* for its page endpoint and its widget catalog, and answers what each said.
EXTENDS Prelude

\* probePeer: "It sends two unsigned GETs to the origin you name, nothing else." Each of the two
\* is asked once.
AskedOnce(asks) == asks <= 1

\* PeerProbe's pages: "'signed' (401: it verifies signatures), 'open' (200: it serves anyone),
\* 'absent' (404), 'unreachable' (no answer in time), or another status." and "A redirect is never
\* followed: it reads as its status". The page endpoint's answer, as the probe reads it.
PagesOf(answer) ==
    CASE answer = "s401" -> "signed"
      [] answer = "s200" -> "open"
      [] answer = "s404" -> "absent"
      [] answer \in {"null", "out", "hung"} -> "unreachable"
      [] OTHER -> answer
PagesRead(answered, pages, answer) == answered => pages = PagesOf(answer)

\* PeerProbe's catalog: "null when it serves none, or serves something that is not one", and
\* pages: "a catalog behind one reads as none". A catalog is read only from an answer of 200 whose
\* body is one.
CatalogRead(answered, catalog, answer, body) ==
    answered => (catalog = "listed" <=> answer = "s200" /\ body = "catalog")

\* probePeer: "Each waits at most" its timeout, and "a peer that does not answer in time is"
\* unreachable. Once the time is up, nothing the probe asked is still out.
InTime(up, out) == up => ~out

\* probePeer: "aborting `signal` rejects with its reason." A probe whose signal aborted before it
\* answered rejects with that reason.
AbortRejects(aborted_first, settled) == aborted_first /\ settled # "no" => settled = "abort"

\* probePeer: "A peer that cannot be reached, or whose connection breaks off mid-answer, gives no
\* answer rather than a rejection", and its catalog ("null when it serves none, or serves something that is not
\* one"): a probe whose signal did not abort first answers what the peer said, and rejects with
\* nothing else.
AnswersUnlessAborted(aborted_first, settled) == ~aborted_first => settled \in {"no", "answer"}

\* AGENTS.md: "Every listener, timer, observer and fetch has an owner." Once the probe
\* settled, it holds no timer, no listener on the caller's signal and nothing it asked.
Released(settled, held) == settled # "no" => ~held

\* probePeer: "Each waits at most" its timeout: a probe called ends.
Running(called, settled) == called /\ settled = "no"
Ended(called, settled) == called => settled # "no"
====

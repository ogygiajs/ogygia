---- MODULE LateStreamPromise ----
\* What a streamed page owes its visitor and its app, from the JSDoc of `stream_document`,
\* `error_card_html`, `late_region_chunks` and `until_drained` (packages/router/src/stream.ts), with
\* no mechanism. The shell goes out at once; each late part fills its slot as it settles; the stream
\* ends with the tail, or when the visitor leaves, or when the request ends.
EXTENDS Prelude

\* stream_document: "The stream ends when the visitor leaves (the body is cancelled) or `request`
\* ends". A request that ended leaves no body open for a reader to wait on.
EndsWithRequest(ended, open) == ended => ~open

\* stream_document: "The stream ends when the visitor leaves". Nothing is written into a stream that
\* ended.
NothingAfterEnd(wrote) == ~wrote

\* stream_document: "and its chunk source is ended with it". Once the stream stopped, the page is
\* asked for no more chunks, and a page that was still making one is ended once that one is made
\* (one whose own work never ends, one that hangs, is past what any code can end).
NotAskedAfter(asked) == ~asked
Unowed(st, page) == ~(st \in {"left", "ended"} /\ page \in {"running", "parked"})

\* AGENTS.md: "Every failure is handled with a reason or reported with a message code". A
\* throw in the chunk path after its stream stopped (the page's, or a region's value that cannot
\* bake) is no unhandled rejection.
Heard(unheard) == ~unheard

\* stream_document: "a later throw cannot change them: it becomes an error card in `error_slot`".
\* error_card_html: "a stream must never end broken or empty".
Carded(threw, card) == threw => card

\* late_region_chunks: "A rejection, or a value that cannot bake, becomes that slot's error card;
\* the others are unaffected". A slot shows its own part: a region that resolved shows its html, one
\* that failed (it rejected, or its value could not bake) its card.
OwnPart(shows_html, shows_card, resolved, failed) ==
    /\ shows_html => resolved
    /\ shows_card => failed

\* The flags docs' exposures page: "A view counts a name only after its read, and every read before
\* the request's scope ends: a late region's read is counted." A view taken once a stream closed
\* whole counts exactly the varies its parts read; one not yet taken counts none.
ExposedAfterRead(taken, counted, read, closed) ==
    /\ taken => counted = read
    /\ closed => taken

\* until_drained: "It ends only when every source ended and a last take finds none: no slot is left
\* that nothing fills."
Drained(closed, unfilled) == closed => ~unfilled

\* stream_document: "each later chunk follows as an inert `<template>` that core's late boot script
\* swaps into its slot as it parses, then the tail." The tail goes out exactly when the stream
\* closes.
TailLast(closed, tail) == closed <=> tail
====

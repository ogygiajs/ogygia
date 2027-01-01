---- MODULE LateStream ----
\* A streamed page's late parts (packages/router/src/stream.ts): `stream_document` over
\* `until_drained`, over `merge_chunks` of the page generator's remaining yields
\* (`page_slot_chunks`) and the request's late regions (`late_region_chunks`), as router.ts composes
\* them for a GET page that has both.
\*
\* The shell (everything up to `</body>`) goes out at once. Then each late part goes out as it
\* settles: a chunk the page generator yields fills the page slot, and a late region's promise fills
\* its own slot with its html, or with an error card when it rejects or its value cannot bake
\* (`bake_yield` refuses it). A region's html may register a region of its own
\* (`<Region of={promise}>` inside it): it is taken after that chunk and streams with the rest. A
\* page generator that throws puts an error card in the page slot. Once every part settled and nothing
\* new registered, the tail goes out and the stream closes. A part may hang (its promise never
\* settles, the generator never yields again): nothing can promise past it, so the stream stays open
\* until the visitor leaves (the body is cancelled) or the request ends. Either stops the stream:
\* nothing more is written, the page is asked for no more chunks, and a page that was making one
\* when it stopped is ended once that one is made (its `finally` runs). A request that ended ends
\* the body, so no reader waits on it for ever.
\*
\* Not modelled: a page with no generator or no late region (router.ts passes one source alone, not
\* merged), a page chunk that registers a region (`until_drained` takes after every chunk, the
\* page's too; the page's chunk is a step it owes, and a region it registers would be work that step
\* starts, which only the app may start), the bytes of the shell and the tail (`head_end`,
\* `body_end`, `LATE_BOOT_SCRIPT`), what an error card says (`error()`'s message, a code, or
\* nothing), a page yield that fails to bake (`page_slot_chunks` makes it the page's card, as it
\* makes the generator's own throw), a source whose own cleanup throws (`cleanup_failed`), the
\* response's status and headers, a region that settles before the stream starts (it streams first,
\* as one that settles at once), a page that fails before the stream starts (its first yield cannot
\* bake, or the document throws: router.ts ends the generator through its owner, `own_page`, under
\* the request's owner, before any step of this design; the router's tests hold it), and
\* backpressure (the body is read as it is written).
EXTENDS Prelude, Planted, Integers

CONSTANTS MaxYields, MaxRegions

Regions == 1..MaxRegions
PageOutcomes == {"yield", "done", "throw"}
RegionOutcomes == {"html", "nest", "reject", "unbaked"}

\* st: the stream ("streaming", "closed": the tail out, "left": the visitor cancelled the body,
\* "ended": the request ended). open: the body still open to a reader. tail: the tail went out. pg:
\* the page generator ("running": making its next chunk, "hung", "done": returned, "threw": threw
\* while streaming, "fell": threw after the stream stopped, "parked": held at a yield and never
\* ended, "ended": ended by the stream). ys: chunks the page made. sp: page chunks sent. pcard: the
\* page slot's error card sent. reg: each region ("none", "registered": registered and never taken,
\* "pending", "hung", "resolved", "rejected", "unbaked": its value could not bake). src: the source
\* that holds it ("lr": the request's late regions, "n": taken after a chunk). rs: what each
\* region's slot was sent ("none", "html", "card"). lag: how far a stop has yet to reach down the
\* sources: "ud" (`until_drained` has yet to hear it), "mg" or "mgn" (`merge_chunks` has yet to hear
\* it, and its next was asked for by no wait, or by one), "ps" or "psr" (`page_slot_chunks` has yet
\* to hear it, likewise), "none". asked: the page was asked for a chunk after the stream stopped.
\* wrote: something was written after the stream stopped. unheard: a throw in the chunk
\* path went unheard (an unhandled rejection). counted: the view, once taken, and the varies it
\* counted.
VARIABLES st, open, tail, pg, ys, sp, pcard, reg, src, rs, lag, asked, wrote, unheard, counted

vars == <<st, open, tail, pg, ys, sp, pcard, reg, src, rs, lag, asked, wrote, unheard, counted>>

P == INSTANCE LateStreamPromise

Init ==
    /\ st = "streaming"
    /\ open = TRUE
    /\ tail = FALSE
    /\ pg = "running"
    /\ ys = 0
    /\ sp = 0
    /\ pcard = FALSE
    /\ \E S \in (SUBSET Regions) \ {{}} :
           reg = [r \in Regions |-> IF r \in S THEN "pending" ELSE "none"]
    /\ src = [r \in Regions |-> "lr"]
    /\ rs = [r \in Regions |-> "none"]
    /\ lag = "none"
    /\ asked = FALSE
    /\ wrote = FALSE
    /\ unheard = FALSE
    /\ counted = [taken |-> FALSE, names |-> {}]

\* Where a stop has yet to reach a layer that asks the page for chunks.
Above == {"ud", "mg", "mgn"}

\* Where a throw of the page's still reaches a wait that hears it.
Raced == {"ud", "mgn", "psr"}

\* Nothing is left to stream: the page returned or threw, and no taken region is still to settle.
AllIn(p, g) == p \in {"done", "threw"} /\ \A r \in Regions : g[r] \notin {"pending", "hung"}

\* The varies read by the parts sent while streaming: the page's once a chunk of it went out, each
\* region's once its html did.
ReadBy(s, g) == (IF s > 0 THEN {<<"page", 0>>} ELSE {}) \cup {<<"region", r>> : r \in {q \in Regions : g[q] = "html"}}

\* With ends, the tail goes out and the stream closes (with no_tail, it closes with no tail), and the
\* scope's end counts the view: every vary read by then (with exposed_at_shell, only what the
\* shell had read, none). `s` and `g`: the page chunks and the slots sent after this step.
CloseIf(ends, s, g) ==
    IF ends
    THEN /\ st' = "closed"
         /\ open' = FALSE
         /\ tail' = ~Bug("no_tail")
         /\ counted' = [taken |-> TRUE, names |-> IF Bug("exposed_at_shell") THEN {} ELSE ReadBy(s, g)]
    ELSE UNCHANGED <<st, open, tail, counted>>

\* The visitor leaves: the body is cancelled (with asks_after_stop, the stop reaches each source only
\* as a chunk comes up through it).
Leaves ==
    /\ st = "streaming"
    /\ st' = "left"
    /\ open' = FALSE
    /\ lag' = IF Bug("asks_after_stop") THEN "ud" ELSE "none"
    /\ UNCHANGED <<tail, pg, ys, sp, pcard, reg, src, rs, asked, wrote, unheard, counted>>

\* The request ends (its signal aborts): the stream stops and its body ends (with left_open, the
\* body is left open; with asks_after_stop, as in Leaves).
RequestEnds ==
    /\ st = "streaming"
    /\ st' = "ended"
    /\ open' = Bug("left_open")
    /\ lag' = IF Bug("asks_after_stop") THEN "ud" ELSE "none"
    /\ UNCHANGED <<tail, pg, ys, sp, pcard, reg, src, rs, asked, wrote, unheard, counted>>

\* The page generator's work for its next chunk never ends.
PageHangs ==
    /\ pg = "running"
    /\ pg' = "hung"
    /\ UNCHANGED <<st, open, tail, ys, sp, pcard, reg, src, rs, lag, asked, wrote, unheard, counted>>

\* Region r's promise never settles.
RegionHangs(r) ==
    /\ reg[r] = "pending"
    /\ reg' = [reg EXCEPT ![r] = "hung"]
    /\ UNCHANGED <<st, open, tail, pg, ys, sp, pcard, src, rs, lag, asked, wrote, unheard, counted>>

App ==
    \/ Leaves
    \/ RequestEnds
    \/ PageHangs
    \/ \E r \in Regions : RegionHangs(r)

\* The page generator's chunk is made: it yields one (at most MaxYields in all), returns or throws.
\* While streaming, a chunk goes out to the page slot and the page is asked for the next; a throw
\* puts the error card there (with throw_no_card, none; with throw_ends_all, the stream closes
\* with it). Once stopped, a chunk is dropped and the page is ended (with asks_after_stop, it is
\* asked again while the stop has not reached it; with never_ended, it is held at its yield), and a
\* throw is still made the page's card, which nothing writes (with fell_unheard, it goes up as a
\* throw, an unhandled rejection once the stop reached past the stream's own wait: no layer is left
\* to hear it); the page's source ends with it, so the stop has nothing left to reach.
PageEnds(o) ==
    /\ pg = "running"
    /\ o = "yield" => ys < MaxYields
    /\ ys' = IF o = "yield" THEN ys + 1 ELSE ys
    /\ IF st = "streaming"
       THEN LET p2 == CASE o = "yield" -> "running" [] o = "done" -> "done" [] OTHER -> "threw"
            IN /\ pg' = p2
               /\ sp' = IF o = "yield" THEN sp + 1 ELSE sp
               /\ pcard' = (pcard \/ (o = "throw" /\ ~Bug("throw_no_card")))
               /\ CloseIf((o = "throw" /\ Bug("throw_ends_all")) \/ AllIn(p2, reg),
                          IF o = "yield" THEN sp + 1 ELSE sp, rs)
               /\ UNCHANGED <<reg, src, rs, lag, asked, wrote, unheard>>
       ELSE /\ pg' = CASE o = "done" -> "done"
                       [] o = "throw" -> "fell"
                       [] lag \in Above -> "running"
                       [] OTHER -> IF Bug("never_ended") THEN "parked" ELSE "ended"
            /\ asked' = (asked \/ (o = "yield" /\ lag \in Above))
            /\ lag' = CASE o = "yield" -> (CASE lag = "ud" -> "mg"
                                               [] lag \in {"mg", "mgn"} -> "ps"
                                               [] OTHER -> "none")
                         [] o = "throw" -> "none"
                         [] OTHER -> lag
            /\ unheard' = (unheard \/ (o = "throw" /\ lag \notin Raced /\ Bug("fell_unheard")))
            /\ UNCHANGED <<st, open, tail, sp, pcard, reg, src, rs, wrote, counted>>

\* Region r's promise settles: with its html, with html that registers another region (the first
\* one free), rejected, or with a value that cannot bake. While streaming, its slot is sent its html
\* or, when it rejected or could not bake, its error card (with reject_blank, html), and a region it
\* registered is taken (with nest_dropped, never). With throw_ends_all, a value that cannot bake is
\* a throw in the chunk path, as the page's own is: the stream closes with an error card in the page
\* slot, the region's own slot gets none, and every region still pending is dropped. Once stopped,
\* nothing is sent (with writes_after_stop, its html is written into the stopped stream), and the
\* chunk, its card or its html, only moves the stop down (with asks_after_stop).
RegionSettles(r, o) ==
    LET free == {q \in Regions : reg[q] = "none"}
        q == CHOOSE q \in free : \A x \in free : q <= x
        failed == o \in {"reject", "unbaked"}
        settled == [reg EXCEPT ![r] = CASE o = "reject" -> "rejected"
                                        [] o = "unbaked" -> "unbaked"
                                        [] OTHER -> "resolved"]
    IN
    /\ reg[r] = "pending"
    /\ o = "nest" => free # {}
    /\ IF st = "streaming" /\ o = "unbaked" /\ Bug("throw_ends_all")
       THEN /\ reg' = settled
            /\ pcard' = TRUE
            /\ CloseIf(TRUE, sp, rs)
            /\ lag' = IF Bug("asks_after_stop") THEN (IF src[r] = "lr" THEN "psr" ELSE "mgn")
                      ELSE "none"
            /\ UNCHANGED <<pg, ys, sp, src, rs, asked, wrote, unheard>>
       ELSE IF st = "streaming"
       THEN LET g == IF o = "nest"
                     THEN [settled EXCEPT ![q] = IF Bug("nest_dropped") THEN "registered"
                                                 ELSE "pending"]
                     ELSE settled
            IN /\ reg' = g
               /\ src' = IF o = "nest" THEN [src EXCEPT ![q] = "n"] ELSE src
               /\ rs' = [rs EXCEPT ![r] = IF failed /\ ~Bug("reject_blank") THEN "card" ELSE "html"]
               /\ CloseIf(AllIn(pg, g), sp, rs')
               /\ UNCHANGED <<pg, ys, sp, pcard, lag, asked, wrote, unheard>>
       ELSE /\ reg' = settled
            /\ lag' = CASE lag = "ud" -> (IF src[r] = "n" THEN "mgn" ELSE "mg")
                         [] lag \in {"mg", "mgn"} /\ src[r] = "lr" -> "psr"
                         [] OTHER -> lag
            /\ rs' = IF Bug("writes_after_stop") /\ st # "closed"
                     THEN [rs EXCEPT ![r] = "html"] ELSE rs
            /\ wrote' = (wrote \/ (Bug("writes_after_stop") /\ st # "closed"))
            /\ UNCHANGED <<st, open, tail, pg, ys, sp, pcard, src, asked, unheard, counted>>

\* The page is owed the end of the chunk it is making, and its own end once the stream stopped; the
\* regions are owed their promises settling.
Owers == {"page", "regions"}
Busy(o) ==
    IF o = "page" THEN pg \in {"running", "parked"}
    ELSE \E r \in Regions : reg[r] = "pending"
OwedBy(o) ==
    \/ o = "page" /\ \E x \in PageOutcomes : PageEnds(x)
    \/ o = "regions" /\ \E r \in Regions, x \in RegionOutcomes : RegionSettles(r, x)

EndsWithRequest == P!EndsWithRequest(st = "ended", open)
NothingAfterEnd == P!NothingAfterEnd(wrote)
NotAskedAfter == P!NotAskedAfter(asked)
Heard == P!Heard(unheard)
Carded == P!Carded(pg = "threw", pcard)
OwnPart ==
    \A r \in Regions :
        P!OwnPart(rs[r] = "html", rs[r] = "card", reg[r] = "resolved",
                  reg[r] \in {"rejected", "unbaked"})
Drained == P!Drained(st = "closed", \E r \in Regions : reg[r] # "none" /\ rs[r] = "none")
TailLast == P!TailLast(st = "closed", tail)
ExposedAfterRead ==
    P!ExposedAfterRead(counted.taken, counted.names, ReadBy(sp, rs), st = "closed")
SourceEnds == ~P!Unowed(st, pg) ~> P!Unowed(st, pg)
====

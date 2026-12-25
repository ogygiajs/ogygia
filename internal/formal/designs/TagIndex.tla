---- MODULE TagIndex ----
\* The tag index of postrender's stored pages (packages/postrender/src/registry.ts: `evict_tags`,
\* `store_render`, `store_hit`, the page's flight and the self-evict outbox; the store's tag index in
\* packages/postrender/src/adapters/tag-index.ts, the one Valkey and Upstash share), for one page,
\* asked for by GETs one after another while an editor publishes data sources (clears by source:
\* `invalidate(fn, args)`, each one tag).
\*
\* A GET asks the store for the page: a copy that answers is served (a hit). A miss opens the page's
\* flight and renders it, reading one source (which one may change from render to render) at the
\* version it has then. A clear by source makes a new version of its source, ends every render in
\* flight (a render's receipts are not known until it ends), and sends the store one take of its
\* tag: every page filed under it is deleted, then the tag's set. It answers once the take answers.
\* A render that ends while its flight is ended is sent to its visitor and stored nowhere; one that
\* ends while a clear of its source is out likewise. Any other puts its page, filed under its
\* source and under no other (with old_tags_kept, it stays filed under the sources an earlier render
\* read). A put writes in two parts: the source's tag first, then the page (with page_before_tags,
\* the page first, as the Workers KV store once did, #3084). Nothing else
\* lands between the two (Valkey runs them as one script; the KV store's take between them is not
\* modelled). A put answers, or fails: before it landed, between its two parts, or after (the
\* connection drops after the script ran). A render a clear ended
\* while its put was out takes its page back out once the put answers, whether it answered or
\* failed (with failed_put_kept, a failed put is never taken back), and is sent to its visitor.
\* A put that fails for a render no clear ended may have landed too: its GET is answered at once,
\* and its page is taken back out after the GET (`take_back`); while that take-back is out, a render
\* that ends stores nothing (it counts as an evict of the page).
\*
\* A page is stamped when its render ends: `s`, the clears started by then (the code's wall clock,
\* a millisecond a step). A stale render's take-back may be refused (the self-evict's 3 tries within
\* 2 s each refused, as one step), and so may a clear's take, before it landed (its one try): the
\* GET or the clear is answered, and the page may stay stored until its TTL. Until then a HOLD (the
\* guard's doubt) keeps every page stamped at or before it from GETs: the stale write's own stamp,
\* or, for a clear, the last stamp before it started, whatever source the page read (a stored copy
\* does not say its tags). A GET that finds a held page is a miss (with refused_served or
\* clear_refused_served, it is served the page from before the clear). Nothing of it is out, so a
\* render that ends then puts its page, stamped later, which a GET is served. The holds are let go
\* when their TTLs pass (with no_deadline, never), together: each guard's TTL runs from when it
\* opened, so the code's end milliseconds apart, which the design does not tell apart
\* (store-guards.test.ts holds each to its own); the store has dropped every page they held then.
\*
\* The store answers each take and take-back in two steps: the call lands, then its answer comes
\* back; a put lands in its two parts, then answers. A get lands and answers in one step
\* (StoredPage holds a get against the calls out).
\*
\* Not modelled: GETs at once (StoredPage: joins, a get against a take-back out), clears by path or
\* prefix (StoredPage), a render that reads two sources (each is filed under each, as one), the
\* build's tag (each page carries it: DeployThaw), the edges' purges, expiry but a held page's (a tag
\* set lives as long as its longest-lived page: kv-tag-sets.test.ts), a take refused after it landed
\* (its pages are gone), the Workers KV store's take (a list of its tag's keys, then a
\* delete per page: a put between them is a page the take does not see) and a take between a KV
\* put's two parts, the memory store (its index is rebuilt on every put, in one step), replicas (a
\* clear stops the renders of its own process alone: another process sharing the store may serve a
\* held page until its TTL), the self-evict's retries one by one (Outbox), a take-back refused after
\* it landed (its page is gone), a failed put's take-back refused (its page is the render's own,
\* fresh, and the KV store files it first: postrender-sources-and-adapters.test.ts), a clear's
\* take letting a held page go (it waits for its TTL), and a flight that settles before its put
\* answers (store-guards.test.ts). A held page is never served here, so Filed, OnlyItsPages and
\* NotKept are said of a page not held: one may be filed under a newer render's source, which another process's
\* clear then misses; that process may serve it until its TTL anyway.
EXTENDS Prelude, Planted, Integers

CONSTANTS Tags, MaxGets, MaxPubs

Pubs == 1..MaxPubs
NoTag == "none"
None == [tag |-> NoTag, v |-> 0, s |-> 0]
NoAns == [via |-> "none", tag |-> NoTag, v |-> 0, came |-> 0]

\* ver: each source's version (the clears of it started). npubs: clears started. ptag, pv, pph: each
\* clear's source, the version it made, and its take ("idle", "sent", "landed", "done": answered).
\* gets: GETs that came. rph: the GET out ("idle": none, "render", "put": its put out, "back": its
\* take-back out); rcall: its store call ("none", "sent", "half": a put's first part landed,
\* "landed"); rtag, rv: the source its render
\* reads and the version it read; rs: its stamp, once it ended; rcame: the version of that source the clears answered when it
\* came; rstale: a clear ended its flight. page: what the store keeps (None: nothing), its source,
\* version and stamp. idx: the
\* sources the page is filed under. ans: the last GET answered (how, the source and version it got,
\* and the version of that source the clears answered when it came). bph: the take-back of a page
\* whose put failed for a render no clear ended ("none", "sent", "landed"). held: the holds (a stale
\* render's take-back or a clear's take was refused, and its TTL has not passed), each the newest
\* stamp it holds (d) and whose it is (by: the clear's, or 0, the GET's take-back's).
VARIABLES ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rs, rcame, rstale, page, idx, ans,
    bph, held

vars == <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rs, rcame, rstale, page, idx, ans,
    bph, held>>

P == INSTANCE TagIndexPromise

Init ==
    /\ ver = [t \in Tags |-> 0]
    /\ npubs = 0
    /\ ptag = [p \in Pubs |-> NoTag]
    /\ pv = [p \in Pubs |-> 0]
    /\ pph = [p \in Pubs |-> "idle"]
    /\ gets = 0
    /\ rph = "idle"
    /\ rcall = "none"
    /\ rtag = NoTag
    /\ rv = 0
    /\ rs = 0
    /\ rcame = 0
    /\ rstale = FALSE
    /\ page = None
    /\ idx = [t \in Tags |-> FALSE]
    /\ ans = NoAns
    /\ bph = "none"
    /\ held = {}

\* A hold keeps pg from GETs.
IsHeld(pg) == pg # None /\ \E h \in held : pg.s <= h.d

\* The newest version of t a clear that answered made (0: none answered).
Settled(t) ==
    LET made == {pv[p] : p \in {q \in Pubs : pph[q] = "done" /\ ptag[q] = t}}
    IN IF made = {} THEN 0 ELSE CHOOSE m \in made : \A x \in made : x <= m

\* A clear of t is out (`evicting`: the take of its tag).
Out(t) == \E p \in Pubs : ptag[p] = t /\ P!Out(pph[p])

\* The page's flight is open: from the miss until its render is answered.
Flight == rph \in {"render", "put", "back"}

\* The GET out is answered `via`, with what its render read.
Done(via) ==
    /\ rph' = "idle"
    /\ rcall' = "none"
    /\ ans' = [via |-> via, tag |-> rtag, v |-> rv, came |-> rcame]
    /\ rtag' = NoTag
    /\ rv' = 0
    /\ rs' = 0
    /\ rcame' = 0
    /\ rstale' = FALSE

\* A GET comes, and the store has the page, not held: it is served.
Hit ==
    /\ rph = "idle"
    /\ gets < MaxGets
    /\ page # None
    /\ ~IsHeld(page)
    /\ gets' = gets + 1
    /\ ans' = [via |-> "hit", tag |-> page.tag, v |-> page.v, came |-> Settled(page.tag)]
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, rph, rcall, rtag, rv, rs, rcame, rstale, page, idx, bph,
                   held>>

\* A GET comes, and the store has no page, or a held one: it opens the flight and renders, reading t.
Miss(t) ==
    /\ rph = "idle"
    /\ gets < MaxGets
    /\ page = None \/ IsHeld(page)
    /\ gets' = gets + 1
    /\ rph' = "render"
    /\ rtag' = t
    /\ rv' = ver[t]
    /\ rcame' = Settled(t)
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, rcall, rs, rstale, page, idx, ans, bph, held>>

\* An editor publishes t: a clear of t starts. It ends the render in flight (with no_stale, it
\* goes on), and sends its take.
Publish(t) ==
    /\ npubs < MaxPubs
    /\ LET p == npubs + 1
       IN /\ npubs' = p
          /\ ptag' = [ptag EXCEPT ![p] = t]
          /\ pv' = [pv EXCEPT ![p] = ver[t] + 1]
          /\ pph' = [pph EXCEPT ![p] = "sent"]
    /\ ver' = [ver EXCEPT ![t] = @ + 1]
    /\ rstale' = (rstale \/ (Flight /\ ~Bug("no_stale")))
    /\ UNCHANGED <<gets, rph, rcall, rtag, rv, rs, rcame, page, idx, ans, bph, held>>

App ==
    \/ Hit
    \/ \E t \in Tags : Miss(t)
    \/ \E t \in Tags : Publish(t)

\* The render ends: one a clear ended, or one that ends while a clear of its source or a failed put's
\* take-back is out, is sent to its visitor; any other puts its page, stamped now.
Respond ==
    /\ rph = "render"
    /\ IF rstale \/ Out(rtag) \/ bph # "none"
       THEN Done("fresh")
       ELSE /\ rph' = "put"
            /\ rcall' = "sent"
            /\ rs' = npubs
            /\ UNCHANGED <<rtag, rv, rcame, rstale, ans>>
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, bph, held>>

\* What the put files the page under: the source its render read and no other (with old_tags_kept,
\* the ones it was filed under too; with unfiled, none new).
Filing ==
    IF Bug("unfiled") THEN idx
    ELSE IF Bug("old_tags_kept") THEN [idx EXCEPT ![rtag] = TRUE]
    ELSE [t \in Tags |-> t = rtag]

\* The put's first part lands: the page is filed (with page_before_tags, the page is stored).
PutHalf ==
    /\ rph = "put"
    /\ rcall = "sent"
    /\ rcall' = "half"
    /\ IF Bug("page_before_tags")
       THEN /\ page' = [tag |-> rtag, v |-> rv, s |-> rs]
            /\ UNCHANGED idx
       ELSE /\ idx' = Filing
            /\ UNCHANGED page
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rtag, rv, rs, rcame, rstale, ans, bph, held>>

\* Its second part lands: the page is stored (with page_before_tags, the page is filed).
PutLands ==
    /\ rph = "put"
    /\ rcall = "half"
    /\ rcall' = "landed"
    /\ IF Bug("page_before_tags")
       THEN /\ idx' = Filing
            /\ UNCHANGED page
       ELSE /\ page' = [tag |-> rtag, v |-> rv, s |-> rs]
            /\ UNCHANGED idx
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rtag, rv, rs, rcame, rstale, ans, bph, held>>

\* What follows the put's answer (`failed`: it failed): a render a clear ended takes its page back
\* out (with stale_kept, one whose put answered stays; with failed_put_kept, one whose put failed
\* does); any other is answered, as stored when its put answered.
Back(failed) == rstale /\ IF failed THEN ~Bug("failed_put_kept") ELSE ~Bug("stale_kept")
After(failed) ==
    IF Back(failed)
    THEN /\ rph' = "back"
         /\ rcall' = "sent"
         /\ UNCHANGED <<rtag, rv, rs, rcame, rstale, ans>>
    ELSE Done(IF failed THEN "fresh" ELSE "stored")

\* The put answers.
PutAnswers ==
    /\ rph = "put"
    /\ rcall = "landed"
    /\ After(FALSE)
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, bph, held>>

\* The put fails: before it landed, between its parts, or after.
PutFails ==
    /\ rph = "put"
    /\ rcall \in {"sent", "half", "landed"}
    /\ After(TRUE)
    /\ bph' = IF rstale THEN bph ELSE "sent"
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, held>>

\* The take-back lands: the page is deleted (its tag sets keep it), then answers (with
\* back_unanswered, never).
BackLands ==
    /\ rph = "back"
    /\ rcall = "sent"
    /\ rcall' = "landed"
    /\ page' = None
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rtag, rv, rs, rcame, rstale, idx, ans, bph,
                   held>>

BackAnswers ==
    /\ rph = "back"
    /\ rcall = "landed"
    /\ ~Bug("back_unanswered")
    /\ Done("fresh")
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, bph, held>>

\* The take-back is refused on every try before it landed (with back_unanswered, never answered): the
\* GET is answered, and every page stamped at or before the stale write is held (with refused_served,
\* nothing is).
BackRefused ==
    /\ rph = "back"
    /\ rcall = "sent"
    /\ ~Bug("back_unanswered")
    /\ Done("fresh")
    /\ held' = IF Bug("refused_served") THEN held ELSE held \cup {[d |-> rs, by |-> 0]}
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, bph>>

\* A failed put's take-back lands: the page is deleted (its tag sets keep it), then answers.
TakeBackLands ==
    /\ bph = "sent"
    /\ bph' = "landed"
    /\ page' = None
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rs, rcame, rstale, idx, ans,
                   held>>

TakeBackAnswers ==
    /\ bph = "landed"
    /\ bph' = "none"
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rs, rcame, rstale, page, idx,
                   ans, held>>

\* The holds' TTLs pass: they are let go (with no_deadline, never), and the store has dropped every
\* page they held, each stored no later than its guard opened. Only while no GET, take-back or
\* clear is out: the code answers or gives up each store call within 2 s, sooner than any TTL.
Expires ==
    /\ ~Bug("no_deadline")
    /\ rph = "idle"
    /\ bph = "none"
    /\ \A p \in Pubs : ~P!Out(pph[p])
    /\ held # {}
    /\ held' = {}
    /\ page' = IF IsHeld(page) THEN None ELSE page
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rs, rcame, rstale, idx, ans,
                   bph>>

\* Clear p's take lands, never between a put's two parts: every page filed under its tag is deleted (with take_keeps_pages, none
\* is), then the tag's set. Then it answers (with publish_unanswered, never).
PubLands(p) ==
    /\ pph[p] = "sent"
    /\ rcall # "half"
    /\ pph' = [pph EXCEPT ![p] = "landed"]
    /\ page' = IF idx[ptag[p]] /\ ~Bug("take_keeps_pages") THEN None ELSE page
    /\ idx' = [idx EXCEPT ![ptag[p]] = FALSE]
    /\ UNCHANGED <<ver, npubs, ptag, pv, gets, rph, rcall, rtag, rv, rs, rcame, rstale, ans, bph, held>>

PubAnswers(p) ==
    /\ pph[p] = "landed"
    /\ ~Bug("publish_unanswered")
    /\ pph' = [pph EXCEPT ![p] = "done"]
    /\ UNCHANGED <<ver, npubs, ptag, pv, gets, rph, rcall, rtag, rv, rs, rcame, rstale, page, idx, ans,
                   bph, held>>

\* Clear p's take is refused before it landed: the clear answers, and every page stamped before it
\* started is held, whatever source it read (with clear_refused_served, nothing is).
PubRefused(p) ==
    /\ pph[p] = "sent"
    /\ pph' = [pph EXCEPT ![p] = "done"]
    /\ held' = IF Bug("clear_refused_served") THEN held ELSE held \cup {[d |-> p - 1, by |-> p]}
    /\ UNCHANGED <<ver, npubs, ptag, pv, gets, rph, rcall, rtag, rv, rs, rcame, rstale, page, idx, ans,
                   bph>>

\* The GET out is owed its render's end and its store calls, and a failed put's take-back after it
\* was answered, and the TTL of a hold its take-back made; each clear, its take, and the TTL of the
\* hold its refused take made.
Owers == {<<"get", 0>>} \cup {<<"pub", p>> : p \in Pubs}
Mine(o, h) == IF o[1] = "get" THEN h.by = 0 ELSE h.by = o[2]
Busy(o) ==
    IF o[1] = "get" THEN P!Asked(rph) \/ bph # "none" \/ \E h \in held : Mine(o, h)
    ELSE P!Out(pph[o[2]]) \/ \E h \in held : Mine(o, h)
OwedBy(o) ==
    \/ o[1] = "get" /\ (Respond \/ PutHalf \/ PutLands \/ PutAnswers \/ PutFails)
    \/ o[1] = "get" /\ (BackLands \/ BackAnswers \/ BackRefused)
    \/ o[1] = "get" /\ (TakeBackLands \/ TakeBackAnswers)
    \/ o[1] = "pub" /\ (PubLands(o[2]) \/ PubAnswers(o[2]) \/ PubRefused(o[2]))
    \/ (\E h \in held : Mine(o, h)) /\ Expires

\* Nothing is out: no GET, no clear and no take-back.
Quiet == rph = "idle" /\ bph = "none" /\ \A p \in Pubs : ~P!Out(pph[p])

NotBefore == P!NotBefore(ans.via # "none", ans.v, ans.came)
NotKept == P!NotKept(page # None /\ ~IsHeld(page) /\ page.v < ver[page.tag], Quiet)
Filed == P!Filed(page # None /\ ~IsHeld(page), page # None /\ idx[page.tag])
OnlyItsPages == \A t \in Tags : P!OnlyIts(idx[t] /\ page # None /\ ~IsHeld(page), page.tag = t)
Answered == P!Asked(rph) ~> P!Answered(rph)
Settles == \A p \in Pubs : P!Out(pph[p]) ~> P!Settled(pph[p])
HeldLetGo == P!Holding(held) ~> P!Cleared(held)
====

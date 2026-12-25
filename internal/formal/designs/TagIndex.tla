---- MODULE TagIndex ----
\* The tag index of the page store's stored pages (core's vary store, packages/core/src/server/
\* vary-store.ts: a ticket's commit, its fence, its evicts again and an evict by tags; the
\* backends' indexes in packages/postrender/src/backends/: the sets Valkey and Upstash share,
\* redis.ts, and the Workers KV index keys, cloudflare-kv.ts), for one page that reads no keyed vary
\* (one leaf), asked for by GETs one after another while an editor publishes data sources (clears
\* by source: an evict by the source's tag, each one tag).
\*
\* A GET asks the store for the page: a copy that answers is served (a hit). A read of the page is
\* refused while a ticket takes a write of it back (`retracting`): the GET misses. A miss opens the
\* page's flight and renders it, reading one source (which one may change from render to render) at
\* the version it has then. A clear by source makes a new version of its source, moves the fence of
\* every ticket (an evict by tags reaches every resource), drops the flights, and sends the backend
\* one take of its tag: each page filed under it whose stored copy read the source is deleted
\* (with take_ignores_copy, every page filed under it), then the tag's set. It answers once the take
\* answers. The visitor's answer leaves as its render ends. Then the ticket commits: one whose fence
\* moved, or that ends while a clear or an evict again of the page is out, writes nothing. Any other
\* puts its page, filed under the source it read and under its resource's id; a put never takes the
\* page out of the sets of sources an earlier render read (the copy it stores says what it read). A
\* put writes in two parts, as the Workers KV store does: the index keys first, then the page (with
\* page_before_tags, the page first). Nothing else lands between the two (the take that would is the
\* KV store's own, not modelled). A put answers; or fails (the outcome is unknown: before it landed,
\* between its parts, or after); or, its page part refused, says nothing was written. Once it
\* answered the fence is checked again: a ticket whose fence moved, or whose put failed, evicts its
\* resource again (with stale_kept, not a moved one whose put answered; with failed_put_kept, not a
\* failed one); one whose put said nothing was written does not. The evict again moves the
\* resource's fence, drops its flight and deletes every page filed under its id, then the id's set;
\* once it answers a second one runs, once every put settled, which moves the fence again and finds
\* nothing to delete (no put lands while an evict again is out). Until the second answers, the
\* page's reads are refused and its tickets write nothing. The GET's work ends when its commit and
\* its evicts again end.
\*
\* The store answers each take and evict again in two steps: the call lands, then its answer comes
\* back (the second evict again in one); a put lands in its two parts, then answers. A get lands and
\* answers in one step (StoredPage holds a get against the calls out).
\*
\* Not modelled: GETs at once (StoredPage: joins, a get against an evict again out), clears by path
\* or prefix (StoredPage), keyed varies (VaryTree: a node and a leaf per value), a render that reads
\* two sources (each is filed under each, as one), the tags every page carries (the build's:
\* DeployThaw; the resource's, the host's, the prefixes'), the edges' purges, expiry, a take or an
\* evict again that is refused or not answered in 2 s (said; this process then serves no copy read
\* before it: core's vary-store tests, "an evict the backend did not confirm"), a backend shared by processes
\* (the evict marks: VaryTree), a commit's timeout (VaryTree), the Workers KV store's take (a list of
\* its tag's keys, then a delete per page: a put between them is a page the take does not see) and
\* its eventual reads, the Valkey store's one-script put (both parts in one step), and the memory
\* backends (their index is rewritten on every put, in one step).
EXTENDS Prelude, Planted, Integers

CONSTANTS Tags, MaxGets, MaxPubs

Pubs == 1..MaxPubs
NoTag == "none"
None == [tag |-> NoTag, v |-> 0]
NoAns == [via |-> "none", tag |-> NoTag, v |-> 0, came |-> 0]

\* ver: each source's version (the clears of it started). npubs: clears started. ptag, pv, pph: each
\* clear's source, the version it made, and its take ("idle", "sent", "landed", "done": answered).
\* gets: GETs that came. rph: the GET out ("idle": none, "render", "put": its commit's put out);
\* rcall: its put ("none", "sent", "half": the index keys landed, "landed"); rtag, rv: the source
\* its render reads and the version it read; rcame: the version of that source the clears answered
\* when it came; rstale: the ticket's fence moved. page: what the store keeps (None: nothing),
\* with the source its stored copy read. idx: the sources whose sets hold the page's key. byid:
\* the resource id's set holds it. ans: the last GET answered (how, the source and version it got,
\* and the version of that source the clears answered when it came). bph: the ticket's evict again
\* ("none", "sent", "landed", "again": the second one out).
VARIABLES ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rcame, rstale, page, idx, byid,
          ans, bph

vars == <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rcame, rstale, page, idx, byid,
          ans, bph>>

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
    /\ rcame = 0
    /\ rstale = FALSE
    /\ page = None
    /\ idx = [t \in Tags |-> FALSE]
    /\ byid = FALSE
    /\ ans = NoAns
    /\ bph = "none"

\* The newest version of t a clear that answered made (0: none answered).
Settled(t) ==
    LET made == {pv[p] : p \in {q \in Pubs : pph[q] = "done" /\ ptag[q] = t}}
    IN IF made = {} THEN 0 ELSE CHOOSE m \in made : \A x \in made : x <= m

\* A clear is out: its evict runs (an evict by tags is a bulk evict, so it fences every ticket).
AnyOut == \E p \in Pubs : P!Out(pph[p])

\* The GET's ticket ends: its flight answered, nothing of it out.
Ends ==
    /\ rph' = "idle"
    /\ rcall' = "none"
    /\ rtag' = NoTag
    /\ rv' = 0
    /\ rcame' = 0
    /\ rstale' = FALSE

\* A GET comes. The store answers with the page, unless an evict again of it is out (with
\* no_retract_check, even then); else it misses, opens the flight and renders, reading t.
Get(t) ==
    /\ rph = "idle"
    /\ gets < MaxGets
    /\ gets' = gets + 1
    /\ IF page # None /\ (bph = "none" \/ Bug("no_retract_check"))
       THEN /\ ans' = [via |-> "hit", tag |-> page.tag, v |-> page.v, came |-> Settled(page.tag)]
            /\ UNCHANGED <<rph, rtag, rv, rcame>>
       ELSE /\ rph' = "render"
            /\ rtag' = t
            /\ rv' = ver[t]
            /\ rcame' = Settled(t)
            /\ UNCHANGED ans
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, rcall, rstale, page, idx, byid, bph>>

\* An editor publishes t: a clear of t starts. It moves the fence of the ticket out (with no_stale,
\* it does not), and sends its take.
Publish(t) ==
    /\ npubs < MaxPubs
    /\ LET p == npubs + 1
       IN /\ npubs' = p
          /\ ptag' = [ptag EXCEPT ![p] = t]
          /\ pv' = [pv EXCEPT ![p] = ver[t] + 1]
          /\ pph' = [pph EXCEPT ![p] = "sent"]
    /\ ver' = [ver EXCEPT ![t] = @ + 1]
    /\ rstale' = (rstale \/ (rph # "idle" /\ ~Bug("no_stale")))
    /\ UNCHANGED <<gets, rph, rcall, rtag, rv, rcame, page, idx, byid, ans, bph>>

App ==
    \/ \E t \in Tags : Get(t)
    \/ \E t \in Tags : Publish(t)

\* The render ends: the visitor is answered. A ticket whose fence moved, or that ends while a clear
\* or an evict again of the page is out, writes nothing; any other puts its page.
Respond ==
    /\ rph = "render"
    /\ ans' = [via |-> "fresh", tag |-> rtag, v |-> rv, came |-> rcame]
    /\ IF rstale \/ AnyOut \/ bph # "none"
       THEN Ends
       ELSE /\ rph' = "put"
            /\ rcall' = "sent"
            /\ UNCHANGED <<rtag, rv, rcame, rstale>>
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, byid, bph>>

\* The put's index keys: the page's key filed under its resource id, and under the source its
\* render read (with unfiled, not under the source); the sets of the sources an earlier render read
\* keep it.
Index ==
    /\ idx' = IF Bug("unfiled") THEN idx ELSE [idx EXCEPT ![rtag] = TRUE]
    /\ byid' = TRUE
Store == page' = [tag |-> rtag, v |-> rv]

\* The put's first part lands: the index keys (with page_before_tags, the page).
PutHalf ==
    /\ rph = "put"
    /\ rcall = "sent"
    /\ rcall' = "half"
    /\ IF Bug("page_before_tags")
       THEN Store /\ UNCHANGED <<idx, byid>>
       ELSE Index /\ UNCHANGED page
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rtag, rv, rcame, rstale, ans, bph>>

\* Its second part lands: the page (with page_before_tags, the index keys).
PutLands ==
    /\ rph = "put"
    /\ rcall = "half"
    /\ rcall' = "landed"
    /\ IF Bug("page_before_tags")
       THEN Index /\ UNCHANGED page
       ELSE Store /\ UNCHANGED <<idx, byid>>
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rtag, rv, rcame, rstale, ans, bph>>

\* The put answers, and the fence is checked again: a ticket whose fence moved evicts its resource
\* again (with stale_kept, it does not); any other stored its page.
PutAnswers ==
    /\ rph = "put"
    /\ rcall = "landed"
    /\ Ends
    /\ bph' = IF rstale /\ ~Bug("stale_kept") THEN "sent" ELSE "none"
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, byid, ans>>

\* The put fails, before it landed, between its parts or after: it may have written, so the ticket
\* evicts its resource again (with failed_put_kept, it does not).
PutFails ==
    /\ rph = "put"
    /\ rcall \in {"sent", "half", "landed"}
    /\ Ends
    /\ bph' = IF Bug("failed_put_kept") THEN "none" ELSE "sent"
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, byid, ans>>

\* Its page part is refused: the backend wrote nothing, so nothing is evicted again.
PutRefused ==
    /\ rph = "put"
    /\ rcall = "half"
    /\ Ends
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, page, idx, byid, ans, bph>>

\* The evict again lands: every page filed under the resource's id is deleted, then the id's set
\* (the source sets keep the key).
BackLands ==
    /\ bph = "sent"
    /\ bph' = "landed"
    /\ page' = IF byid THEN None ELSE page
    /\ byid' = FALSE
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rcame, rstale, idx, ans>>

\* It answers (with back_unanswered, never), and the second one starts: it moves the resource's
\* fence again, so a ticket out writes nothing.
BackAnswers ==
    /\ bph = "landed"
    /\ ~Bug("back_unanswered")
    /\ bph' = "again"
    /\ rstale' = (rstale \/ rph # "idle")
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rcame, page, idx, byid,
                   ans>>

\* The second evict again lands and answers: the id's set is empty by now.
AgainAnswers ==
    /\ bph = "again"
    /\ bph' = "none"
    /\ UNCHANGED <<ver, npubs, ptag, pv, pph, gets, rph, rcall, rtag, rv, rcame, rstale, page, idx,
                   byid, ans>>

\* Clear p's take lands, never between a put's two parts: each page filed under its source whose
\* stored copy read it is deleted (with take_ignores_copy, whatever the copy read; with
\* take_keeps_pages, none is), then the source's set.
PubLands(p) ==
    /\ pph[p] = "sent"
    /\ rcall # "half"
    /\ pph' = [pph EXCEPT ![p] = "landed"]
    /\ page' = IF /\ page # None
                  /\ idx[ptag[p]]
                  /\ (page.tag = ptag[p] \/ Bug("take_ignores_copy"))
                  /\ ~Bug("take_keeps_pages")
               THEN None ELSE page
    /\ idx' = [idx EXCEPT ![ptag[p]] = FALSE]
    /\ UNCHANGED <<ver, npubs, ptag, pv, gets, rph, rcall, rtag, rv, rcame, rstale, byid, ans, bph>>

\* Then it answers (with publish_unanswered, never).
PubAnswers(p) ==
    /\ pph[p] = "landed"
    /\ ~Bug("publish_unanswered")
    /\ pph' = [pph EXCEPT ![p] = "done"]
    /\ UNCHANGED <<ver, npubs, ptag, pv, gets, rph, rcall, rtag, rv, rcame, rstale, page, idx, byid,
                   ans, bph>>

\* The GET's work: its render, its commit and its evicts again.
Work == IF rph = "idle" /\ bph = "none" THEN "idle" ELSE "busy"

\* The GET out is owed its render's end, its put and its evicts again; each clear, its take.
Owers == {<<"get", 0>>} \cup {<<"pub", p>> : p \in Pubs}
Busy(o) == IF o[1] = "get" THEN P!Asked(Work) ELSE P!Out(pph[o[2]])
OwedBy(o) ==
    \/ o[1] = "get" /\ (Respond \/ PutHalf \/ PutLands \/ PutAnswers \/ PutFails \/ PutRefused)
    \/ o[1] = "get" /\ (BackLands \/ BackAnswers \/ AgainAnswers)
    \/ o[1] = "pub" /\ (PubLands(o[2]) \/ PubAnswers(o[2]))

\* Nothing is out: no GET, no evict again and no clear.
Quiet == Work = "idle" /\ \A p \in Pubs : ~P!Out(pph[p])

NotBefore == P!NotBefore(ans.via # "none", ans.v, ans.came)
NotKept == P!NotKept(page # None /\ page.v < ver[page.tag], Quiet)
Filed == P!Filed(page # None, page # None /\ idx[page.tag])
OnlyItsPages == [][\A p \in Pubs :
                     P!OnlyIts(pph[p] = "sent" /\ pph'[p] = "landed" /\ page # None /\ page' = None,
                               page.tag = ptag[p])]_vars
Answered == P!Asked(Work) ~> P!Answered(Work)
Settles == \A p \in Pubs : P!Out(pph[p]) ~> P!Settled(pph[p])
====

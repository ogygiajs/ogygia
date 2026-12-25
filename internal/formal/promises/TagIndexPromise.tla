---- MODULE TagIndexPromise ----
\* What postrender owes the pages it stores and the clears by data source that name them, from the
\* postrender docs (apps/docs/src/content/docs/12-postrender: 04-invalidate, 05-stores) and
\* AGENTS.md, with no mechanism. A page is stored with the version of each source its render read;
\* a clear by source makes a new version of that source, and names the pages whose render read it.
EXTENDS Prelude

\* "clears exactly the pages whose render called getDoc('promo'), at the store and at every edge,
\* however many there are." A request that came after a clear by source answered is never answered
\* with a page whose render read that source before the clear.
NotBefore(answered, version, came) == answered => version >= came

\* "Postrender doesn't store that render." and "A clear by source stops every render in progress,
\* since a render's receipts aren't all known until it ends." Once nothing is out, the store keeps
\* no page whose render read a source at a version a clear has since replaced.
NotKept(old, quiet) == quiet => ~old

\* "Replicas sharing the server then never leave a page that a clear by source misses." A stored
\* page is filed under each source its render read.
Filed(stored, filed) == stored => filed

\* "clears exactly the pages whose render called getDoc('promo')". A page is filed under a source
\* only while its stored render read it: a clear of a source the stored render did not read leaves
\* it stored.
OnlyIts(filed, read) == filed => read

\* "A wait never hangs" and "the next request renders it again and stores the new version." A
\* request that came is answered.
Asked(s) == s # "idle"
Answered(s) == s = "idle"

\* "A wait never hangs". A clear that started answers.
Out(s) == s \in {"sent", "landed"}
Settled(s) == s = "done"

\* "A stored page is cleared after `ttl` seconds, whatever happens." A page held back from GETs
\* while the store has not confirmed it gone is let go once its TTL passes.
Holding(held) == held # {}
Cleared(held) == held = {}
====

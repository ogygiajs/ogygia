---- MODULE TagIndexPromise ----
\* What the page store owes the pages it stores and the clears by data source that name them, from
\* the postrender docs (apps/docs/src/content/docs/12-postrender: 06-invalidate, 10-stores,
\* 11-backends) and AGENTS.md, with no mechanism. A page is stored with the version of each source
\* its render read; a clear by source makes a new version of that source, and names the pages whose
\* render read it.
EXTENDS Prelude

\* "clears every page whose render called `getDoc('promo')`, at origin and at every edge." A request
\* that came after a clear by source answered is never answered with a page whose render read that
\* source before the clear.
NotBefore(answered, version, came) == answered => version >= came

\* "any render that started before the eviction is prevented from storing its result afterward" and
\* "When the outcome is ambiguous (such as a timeout), the store evicts the key afterward in case
\* the write actually landed." Once nothing is out, the store keeps no page whose render read a
\* source at a version a clear has since replaced.
NotKept(old, quiet) == quiet => ~old

\* "Write the entry and index `key` under its resource `id` and each of its `tags`." A stored page
\* is filed under each source its render read.
Filed(stored, filed) == stored => filed

\* "evicts by id, id prefix and tag reach exactly their entries". A clear of a source takes a page
\* out only when its stored render read it.
OnlyIts(cleared, read) == cleared => read

\* "A wait never hangs". A request that came is answered, and all it started ends.
Asked(s) == s # "idle"
Answered(s) == s = "idle"

\* "A wait never hangs". A clear that started answers.
Out(s) == s \in {"sent", "landed"}
Settled(s) == s = "done"
====

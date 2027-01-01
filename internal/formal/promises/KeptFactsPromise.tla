---- MODULE KeptFactsPromise ----
\* What a page view's kept facts owe its holes and every other visitor, from the changelog of #2458,
\* internal/notes/INVARIANTS.md (KEPT-FACTS) and the JSDoc of packages/core/src/server/
\* kept-facts.ts, with no mechanism. A hit is a hole rendered from facts a page render kept; any
\* other ask looks its page up.
EXTENDS Prelude

\* The changelog of #2458: "A page's holes now render from the facts its own render recorded, for
\* the same browser within 5 seconds". KEPT-FACTS: "a page view's facts reach only its own browser's
\* holes". A hit gives the facts of a page view of the visitor that asks, never another's.
OwnVisitor(hit, viewer, asker) == hit => viewer = asker

\* KEPT-FACTS: the address is "the visitor", "the page href, the keyed version its holes carry
\* (`pv`)"; a version made from lossy text "would name another visitor's data alike". A hit gives
\* the facts of the version the hole asks for.
ItsVersion(hit, got, asked) == hit => got = asked

\* KEPT-FACTS: "Keep facts for a route a universal load can change, one the build does not know, or
\* a page that did not answer 2xx" is what it must not do; "(not in dev)". A hit gives the facts of
\* a page view that answered 2xx, on a route the build knows and no universal load changes.
FromAnswered(hit, ok) == hit => ok
OnlyKeptRoutes(hit, keeps) == hit => keeps

\* KEPT-FACTS: "A write (any request but GET, HEAD, OPTIONS and the holes' own batch) that passes
\* ogygia's handle in this process puts every page view its browser kept out of date when it begins
\* and when it ends". A hit gives the facts of a page view no write of its browser began or ended
\* since its render began: the writes it had seen begin and end are all there are.
NoWriteSince(hit, seen, now) == hit => seen = now

\* The changelog of #2458: "within 5 seconds". KEPT-FACTS: "a late hole reuses its page's facts for
\* at most 5 s", "for at most the keep time".
WithinKeep(hit, age, keep) == hit => age < keep

\* KEPT_FACTS_READ: "Which requests may render from kept facts: the one place that says it."
\* KEPT-FACTS: "a GET hole or the holes' batch POST whose page-reading holes all carry one `pv`;
\* remote calls never." A hit is an ask of a hole or a batch whose holes carry one version.
ByTheTable(hit, one_version, remote) == hit => (one_version /\ ~remote)

\* The changelog of #2458: the holes render from those facts "instead of running the page's server
\* loads again". KEPT-FACTS: "a GET hole or the holes' batch POST whose page-reading holes all carry
\* one `pv`". A hole of the visitor, alone or in a batch whose holes all carry the version it asks
\* for, asking for the version of a page view of theirs that keeps its facts, within the keep time
\* and with no write since, is a hit.
HitsWhenKept(kept, one_version_hole, hit) == (kept /\ one_version_hole) => hit
====

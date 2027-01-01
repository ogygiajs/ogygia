---- MODULE EdgeWalkPromise ----
\* What the edge walk and origin's answers to it owe every visitor, from postrender's edge pages
\* (the proposed sentences below, for its docs), with no mechanism. The edge reads nodes, computes a
\* key from the request, and looks the page up under it; origin proves the key it is forwarded
\* before any shared cache may keep its answer, and evicts then purges every edge when a page changes.
EXTENDS Prelude

\* Proposed: "A copy the edge serves under a key is the page origin rendered for that key's values,
\* by the program that key names." Every copy the edge holds is its key's page.
EdgeNeverWrongLeaf(stored, its_key) == stored => its_key

\* Proposed: "An answer is public only when the key the edge forwarded names origin's own values and
\* source hashes, on a connection whose edge proof held." No public answer was granted on a key
\* whose values or hashes origin did not compute, or on a connection not proved.
KeyIsProof(values_held, proof_held) == values_held /\ proof_held

\* Proposed: "No node can make a wrong answer public: a node only chooses the key the edge looks up,
\* and origin grants only a key that covers every vary the page read." No public answer was granted
\* on a missing key or one that leaves out a vary the page read.
NodeCannotPublish(covered) == covered

\* Proposed: "A node's answer is never a page: node and page objects never share a key, and a node
\* read is answered with no body." The edge holds no node answer as a page.
NodeNeverPage(node_as_page) == ~node_as_page

\* Proposed: "The edge deletes every `og-` header a request comes with, and origin reads `og-key` and
\* `og-rid` only on a connection whose edge proof held." Origin never acts on an `og-` header a
\* client chose.
ClientKeyStripped(honoured) == ~honoured

\* Proposed: "A proved public answer carries `Vary: og-key`, so a cache in front of origin that keys
\* by URL never keeps it for every key." No cache in front of origin holds a keyed page by its URL
\* alone.
PublicKeyedVariesOnProof(url_keyed) == ~url_keyed

\* Proposed: "An edge that walks an older program's node makes keys origin refuses: it costs a trip
\* to origin and a private answer, never a wrong page." No public answer was granted on a key whose
\* source hash is not origin's.
StaleShapeCostsOnly(hash_held) == hash_held

\* Proposed: "Once an eviction completes and its second purge finishes, no edge holds a pre-change
\* copy of that page under any key." After the second purge, every copy is the new version.
EdgePurgeReachesVariants(settled, all_new) == settled => all_new

\* Proposed: "Edge purges run only after origin has evicted its copy, so a cache refill can never
\* pull stale origin data back into a freshly purged edge." No purge lands before origin's evict.
PurgeAfterEvict(purged, evicted) == purged => evicted

\* Proposed: "An answer that carries the edge's new `og-vid` cookie is never stored: the cookie is
\* added on the way out." No edge copy carries a `Set-Cookie`.
MintNeverCached(cookie_kept) == ~cookie_kept

\* Proposed: "Origin persists no state for an edge-minted `og-vid`, so a visitor's first response
\* writes nothing of its own." No state was persisted for an edge-minted id.
EdgeMintNotPersisted(persisted) == ~persisted

\* Proposed: "With no page changing, a visitor who asks again is served by the edge within two
\* trips to origin: the first teaches the edge the node, the second stores the page." A visitor
\* asking again is served from the edge, after at most two trips.
Seeking(seek) == seek = "asking"
EdgeHit(seek) == seek = "hit"
====

---
'@ogygia/core': patch
---

A vary store's take-back of a commit that may have written now holds its page out of hits until every put of the commit has landed and the evict after them has answered, past the ticket's end. Before, a put still out at the ticket's end could land after the last evict, and the page from before a clear was served until its ttl. A store call that never answers keeps its page rendering fresh in that process.

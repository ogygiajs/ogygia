---
'@ogygia/core': patch
---

A vary store's take-back now holds its page out of hits until every put has landed and the evict after them answered, so a put that outlives its ticket no longer brings back the page from before a clear.

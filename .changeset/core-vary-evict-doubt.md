---
'@ogygia/core': patch
'@ogygia/postrender': patch
---

A vary store evict the backend refused, or didn't finish in time (its evict marks included), no longer leaves this server serving the pages from before it, and no longer holds the resource so later renders go unstored.

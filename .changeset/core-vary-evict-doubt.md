---
'@ogygia/core': patch
'@ogygia/postrender': patch
---

A vary store evict the backend refused, or didn't answer within 2 seconds, no longer leaves this server serving the pages from before it, and no longer holds the resource so later renders go unstored.

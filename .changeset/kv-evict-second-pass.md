---
'@ogygia/postrender': patch
---

A Workers KV evict runs a second pass once KV's read lag has passed, so a page stored while the evict ran is no longer left stored with no index key that a later evict could reach.

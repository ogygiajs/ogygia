---
'@ogygia/postrender': patch
---

`ValkeyStore` sends the scan cursor as a string, so prefix evictions work on node-redis v5 (it threw on the number cursor).

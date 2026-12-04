---
'@ogygia/postrender': patch
---

`ValkeyStore` on node-redis v4: a prefix eviction deletes only ogygia's keys (it could delete any key, sessions included).

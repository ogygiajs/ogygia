---
'@ogygia/postrender': patch
---

`ValkeyStore` on node-redis v4 stores pages with the TTL as their expiry (it dropped the TTL).

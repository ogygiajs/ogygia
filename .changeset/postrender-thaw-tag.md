---
'@ogygia/postrender': patch
---

`invalidate(path)` tells federated peers the same encoded path it evicted, so a decoded path like `/a b/` thaws their copies too.

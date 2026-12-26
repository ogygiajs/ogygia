---
'@ogygia/postrender': patch
'@ogygia/core': patch
---

Origin refuses the CDN grant with `strip_conflict` and warns `postrender_strip_conflict` when the edge strips a query parameter the app lists in `vary.query`.

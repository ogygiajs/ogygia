---
'@ogygia/postrender': patch
---

`invalidateWhere({ prefix: '/' })` reaches every page at CloudFront: it sends `/*`, not `//*`.

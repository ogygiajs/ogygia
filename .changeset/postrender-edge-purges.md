---
'@ogygia/postrender': patch
---

`invalidateWhere({ prefix: '/' })` reaches every page at Akamai: each page now carries the root tag `p:/`.

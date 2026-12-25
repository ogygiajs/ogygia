---
'@ogygia/postrender': patch
'@ogygia/core': patch
---

An edge whose `strip` list removes a query parameter the app lists in `vary.query` no longer keeps the page under a key without it: origin reads the edge's `og-strip` header, refuses the CDN grant (`strip_conflict`) and warns `postrender_strip_conflict` once per parameter set.

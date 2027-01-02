---
'@ogygia/router': patch
---

A handler that calls `c.setHeaders()` and returns a `fetch()` response now answers with both sets of headers instead of a 500.

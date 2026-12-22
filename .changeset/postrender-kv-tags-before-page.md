---
'@ogygia/postrender': patch
---

A put that fails part way no longer leaves a page that a clear of its source cannot reach: the KV store writes tag keys before the page, and a failed put's page is taken back out.

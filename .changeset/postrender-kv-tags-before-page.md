---
'@ogygia/postrender': patch
---

A put that fails part way no longer leaves a page that a clear of its source cannot reach: a failed put's page is taken back out, and Workers KV tag keys outlive their page.

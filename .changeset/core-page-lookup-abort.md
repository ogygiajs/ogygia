---
'@ogygia/core': patch
---

A page lookup that gives up now aborts its data request, so the page's `event.request.signal` fires, and a load still running after 60 s is written off and reported.

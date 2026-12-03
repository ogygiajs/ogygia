---
'@ogygia/core': patch
---

A batch of holes is no longer given up while its server is still within its own limits (the page lookup, then the render): it waits 17 s of quiet instead of 10 s, so a slow upstream no longer makes every hole ask again on its own.

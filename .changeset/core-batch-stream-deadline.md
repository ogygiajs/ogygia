---
'@ogygia/core': patch
---

A batch of holes now waits 17 s of quiet instead of 10 s before giving up, so a slow upstream no longer makes every hole ask again on its own.

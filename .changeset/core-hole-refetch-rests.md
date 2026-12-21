---
'@ogygia/core': patch
---

A server island whose refetch fails or is refused while its answer is on screen keeps that answer and goes back to rest: it is no longer marked failed, and `holeFailed` is not told.

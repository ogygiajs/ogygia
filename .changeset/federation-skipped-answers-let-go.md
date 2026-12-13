---
'@ogygia/federation': patch
---

A peer answer that is skipped (a 5xx before the next origin, an expired 403 before its renewal, a failing status) is now let go at once, so its connection is freed instead of held until garbage collection.

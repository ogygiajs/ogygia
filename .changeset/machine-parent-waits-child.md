---
'@ogygia/machine': patch
---

A parent scope closed by one of its child's cleanups now runs its own cleanups after the child's close is done, as the docs promise, instead of in the middle of it.

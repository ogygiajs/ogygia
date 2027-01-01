---
'@ogygia/core': patch
---

Island downloads that start together now queue their per-task steps at once, so on browsers without `scheduler.yield` a slow island mount no longer delays later downloads.

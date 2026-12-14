---
'@ogygia/core': patch
---

A soft refresh that cannot merge its answer now waits for a click navigation in flight instead of reloading over it, and says `soft_refresh_failed` when the browser takes that navigation over.

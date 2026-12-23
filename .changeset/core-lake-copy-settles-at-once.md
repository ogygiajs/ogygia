---
'@ogygia/core': patch
---

A remounted `remount="swr"` lake whose refresh fails, offline or while it retries, now wakes the islands in its kept copy at once instead of when the network returns or the tries run out.

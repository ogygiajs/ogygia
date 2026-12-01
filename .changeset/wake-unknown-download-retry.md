---
'@ogygia/core': patch
---

A region whose code failed to download from a loader that cannot tell how the download went (a module that shares its chunk) now tries again on its backoff, as a dropped download does, instead of failing at once.

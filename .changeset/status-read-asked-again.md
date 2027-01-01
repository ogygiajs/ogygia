---
'@ogygia/core': patch
---

In Safari, a lazy chunk stuck on a failed download now says `chunk_reload_needed` even when core's own status check failed to download too, because that check is now retried like any other chunk.

---
'@ogygia/core': patch
---

Regions the server rate-limited (a 429) wait together for at least its `Retry-After`, plus a random part of it, then ask again together, so a rate limit no longer makes most of a page's regions give up at once.

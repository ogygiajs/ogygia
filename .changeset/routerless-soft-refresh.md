---
'@ogygia/core': patch
---

With `router: false`, `invalidateAll()` and a remote `form()`'s refresh now update `page.data`; a refresh whose page cannot be merged reloads it, and one that cannot fetch the page says `soft_refresh_failed`.

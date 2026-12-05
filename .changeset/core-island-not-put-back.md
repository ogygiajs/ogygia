---
'@ogygia/core': patch
---

A failed hydrate that cannot put the server HTML back now says so with `island_not_put_back`: when no copy was kept (a region over 512 KB, or empty when it connected) or the put-back threw.

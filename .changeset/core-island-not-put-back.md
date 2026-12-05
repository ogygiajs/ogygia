---
'@ogygia/core': patch
---

A failed hydrate that cannot fully put the server HTML back now says so with `island_not_put_back`: no copy was kept (a region over 512 KB, or empty at connect), its elements no longer line up, or the put-back threw.

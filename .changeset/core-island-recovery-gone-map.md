---
'@ogygia/core': patch
---

After a deploy, an island whose kept map names a file a later deploy took reads the map again and wakes, and one island letting a stale map go no longer ends another island's read of it.

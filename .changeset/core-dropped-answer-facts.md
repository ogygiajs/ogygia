---
'@ogygia/core': patch
---

A region answer dropped before it paints, because a newer one painted first, its hole moved, or its region left, no longer adds its page facts to `page.data`.

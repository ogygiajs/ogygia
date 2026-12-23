---
'@ogygia/core': patch
---

A region answer dropped before it paints, because a newer one painted first or its hole moved to a new address, no longer adds its page facts to `page.data`.

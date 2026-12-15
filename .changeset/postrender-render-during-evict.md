---
'@ogygia/postrender': patch
---

A page rendered while an older evict of it is still out now goes to the visitor unstored instead of being lost later, and the next render stores it.

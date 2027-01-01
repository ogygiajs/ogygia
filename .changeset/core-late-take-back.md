---
'@ogygia/core': patch
---

A page store take-back that outlives its render's ticket keeps its page out of hits until the store answers it, so a GET after a clear is never served the page from before it.

---
'@ogygia/postrender': patch
---

A store take-back given up at its 2 s deadline keeps its page guarded until the store answers it, so a late evict no longer deletes a newer page or lets a GET get the page from before a clear.

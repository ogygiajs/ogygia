---
'@ogygia/core': patch
---

A region whose page context or page seed holds a transportable class now tries again on its wake's backoff when the class's module fails to download while online, instead of waking with that value quietly missing for the whole page; once its tries run out it says `transportable_class_missing`, whose text now names the failed download instead of a missing import.

---
'@ogygia/core': patch
---

A transportable class in the page seed or a provided context whose module fails to load no longer leaves that value quietly missing: while the network can heal, the region's wake tries again on its backoff; once its tries run out, or the server answered, `transportable_class_missing` is said once for the page and every region wakes with that value missing, so none fails for a value only one of them reads. A navigation or `invalidateAll` now loads the classes the next page's seed holds before it reads the seed, and says a class that does not load the same way, instead of keeping no page data or the old page's. `transportable_class_missing` now says whether the class's module got no response or the server answered, instead of asking to import the class as a value.

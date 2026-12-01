---
'@ogygia/core': patch
---

A transportable class in the page seed or a provided context whose module fails to load no longer leaves that value quietly missing. The page now tries the class again on its backoff while the network can heal, and waits for the network while the browser is offline. Once its tries run out, or a download got an answer and the module still failed, `transportable_class_missing` is said once for the page, and every region, a live one too, wakes with that value missing. No region fails for a value only one of them reads. A navigation or `invalidateAll` settles the classes the next page's seed holds the same way before it reads the seed, so the page is never left with no data or the old page's. The next page tries a class that dropped afresh. `transportable_class_missing` now says whether the class's module got no response or an answer, and for a class in a region's own props, that the region did not wake, instead of asking to import the class as a value.

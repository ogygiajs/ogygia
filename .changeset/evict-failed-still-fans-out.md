---
'@ogygia/core': patch
'@ogygia/postrender': patch
---

An evict whose backend call fails or times out still purges the edges, tells the bus and the regions, and thaws the peers, since the store may have dropped the pages before its answer was lost. A path or prefix evict that names no page purges the edges by its tags.

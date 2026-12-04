---
'@ogygia/compiler': patch
---

The `island_chunks_not_emitted` build report now names each island it left out, with its region and the hosts a route must render for it to ship (root-relative; a long list names the first ten and counts the rest), not only a count.

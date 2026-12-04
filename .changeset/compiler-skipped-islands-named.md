---
'@ogygia/compiler': patch
---

The `island_chunks_not_emitted` build report now names each island it left out, with the host component the server bundle does not contain (root-relative; a long list names the first ten and counts the rest), not only a count.

---
'@ogygia/core': patch
---

A page lookup already waiting in line misses at once when every page load place becomes stuck, as a new lookup does, instead of waiting out its own 5 s.

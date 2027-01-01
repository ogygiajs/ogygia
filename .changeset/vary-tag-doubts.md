---
'@ogygia/core': patch
'@ogygia/postrender': patch
---

A refused or unanswered tag evict now hides only the stored pages carrying that tag, not every page rendered before it; pages stored by an earlier version record no tags and are still hidden.

---
'@ogygia/core': patch
---

A region whose component throws as it hydrates now keeps its server markup, as the docs say, so a click held while it woke is replayed onto working HTML. Before, the region was left empty.

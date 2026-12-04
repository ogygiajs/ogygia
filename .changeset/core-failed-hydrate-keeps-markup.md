---
'@ogygia/core': patch
---

A region whose component throws as it hydrates now keeps its server markup, as the docs say, with what the visitor typed, ticked, chose, scrolled and focused, so a click held while it woke is replayed onto working HTML, once, and none of the failed component's handlers run. Before, the region was left empty.

---
'@ogygia/core': patch
---

A region that leaves the page while its island fails now names the island's own entry in `island_hydrate_failed`; before, it named whatever entry the region held by then.

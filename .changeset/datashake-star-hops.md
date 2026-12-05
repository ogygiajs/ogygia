---
'@ogygia/datashake': patch
---

A page helper followed through `export *` fan-outs now counts every re-export toward the four-hop limit, looks in each module once, and two modules that `export *` from each other say the helper was not found.

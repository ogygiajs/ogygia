---
'@ogygia/datashake': patch
---

A page helper followed through `export *` fan-outs now counts every re-export toward the four-hop limit, so two modules that `export *` from each other stop with the long-chain reason.

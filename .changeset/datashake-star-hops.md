---
'@ogygia/datashake': patch
---

A page helper followed through `export *` fan-outs now counts every re-export toward the four-hop limit, reads each module at most once per hop count, and two modules that `export *` from each other say the helper was not found.

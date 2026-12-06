---
'@ogygia/datashake': patch
---

A page helper followed through `export *` fan-outs counts every re-export toward the four-hop limit, reads each module once per hop count, and says "not found" for two modules that star-export each other.

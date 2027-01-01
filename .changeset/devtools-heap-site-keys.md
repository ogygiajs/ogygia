---
'@ogygia/devtools': patch
---

The profiler keeps two allocation sites apart when their stacks hash alike (keys are now 64-bit), and the compare view no longer merges a row whose label holds the path separator.

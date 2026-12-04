---
'@ogygia/devtools': patch
---

`settled()` keeps waiting for a region whose wake tries its download again, where it used to count the `regionUnmount` before the retry as the region being done.

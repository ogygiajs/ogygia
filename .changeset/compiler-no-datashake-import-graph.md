---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

Without `datashake()`, a server region looks its page up only when its code imports `$app/state` or `$app/stores` (where every region looked it up on every request), and the build says once that it answered from the imports (`page_reads_by_import`).

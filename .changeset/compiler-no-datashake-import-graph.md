---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

Without `datashake()`, a server region looks its page up only when its code imports `$app/state` or `$app/stores` (where every region looked it up on every request), and the build says once that it answered from the imports (`page_reads_by_import`). Kit's page modules are found by resolving those imports, so a linked or workspace Kit counts too; when neither resolves, every region looks its page up and the build says so (`page_reads_kit_unresolved`).

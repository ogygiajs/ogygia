---
'@ogygia/core': patch
'@ogygia/compiler': patch
---

A build whose islands all wake on `load` (no router, held or peer regions) no longer ships the island warm code, about 0.3 KB less JS per page.

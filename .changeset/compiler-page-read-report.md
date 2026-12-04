---
'@ogygia/compiler': patch
---

A build with `datashake()` prints which server regions read their page (each request for one looks its page up), grouped by the module that made them read, with each region's first import chain to it (`page_read_report`).

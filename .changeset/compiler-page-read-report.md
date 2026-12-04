---
'@ogygia/compiler': patch
---

A server build prints how many server regions read their page (each request for one looks its page up), grouped by the module that made them read, with the first import chains from regions to it (`page_read_report`), when `datashake()` is listed. It lists the top modules and a few chains each; `OGYGIA_PROFILE=1` lists every chain, and its details say how a rules build (`OGYGIA_RULES=1`) catches a region counted as reading nothing that reads anyway.

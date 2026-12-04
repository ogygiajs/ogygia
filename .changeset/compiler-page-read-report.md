---
'@ogygia/compiler': patch
---

A server build prints how many server regions read their page (each request for one looks its page up), grouped by the module that made them read, with the first import chains from regions to it (`page_read_report`); with or without `datashake()`. It lists the top modules and a few chains each; `OGYGIA_PROFILE=1` lists every chain.

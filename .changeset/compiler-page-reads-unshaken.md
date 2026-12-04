---
'@ogygia/compiler': patch
---

Without `datashake()`, a server build says once that every server region looks its page up on each request, and that listing `datashake()` lets the build tell which do not (`page_reads_unshaken`). When `$app/state` and `$app/stores` do not resolve in the server build, it says that every region looks its page up for that reason (`page_reads_kit_unresolved`).

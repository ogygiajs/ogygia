---
'@ogygia/datashake': patch
---

Datashake now tells the build which `page.data` keys each server region reads, so a lookup can skip the loads that cannot answer it.

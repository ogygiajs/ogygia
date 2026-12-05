---
'@ogygia/rewrite': patch
---

The rewrite scan no longer copies the list of open elements for each matched element, so a page with many matched elements nested deep scans in time and memory in step with its size.

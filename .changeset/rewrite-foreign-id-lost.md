---
'@ogygia/rewrite': patch
---

An `og-h` id that ogygia never writes, such as `00` or `0x0`, now counts as a lost mark (`rewrite_marks_lost`) instead of quietly leaving the element unrestored.

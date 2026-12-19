---
'@ogygia/core': patch
---

A region whose keyed list is reordered now moves only the items that changed place (with `moveBefore` where the browser has it), so a focused field keeps focus and an iframe does not reload.

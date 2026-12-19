---
'@ogygia/core': patch
---

A region whose keyed list is reordered now moves only the items that changed place, so a focused field keeps focus, and an iframe does not reload where the browser has `moveBefore`.

An element that orders its own children no longer leaves an earlier item behind when two old items share a key.

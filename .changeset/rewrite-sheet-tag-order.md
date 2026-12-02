---
'@ogygia/rewrite': patch
---

A document chunk writes its sheets in the same order as a region answer, rewrite order then page order, and after the head has closed it writes them all before the chunk's first rewritten element.

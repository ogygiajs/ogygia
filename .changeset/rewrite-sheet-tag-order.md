---
'@ogygia/rewrite': patch
---

A document chunk writes its sheets in the same order as a region answer, rewrite order then page order. After the head has closed it writes them all before the chunk's first rewritten element outside every template, or, when every rewritten element is inside a template or a declarative shadow root, at the next point outside it, so the document always applies them.

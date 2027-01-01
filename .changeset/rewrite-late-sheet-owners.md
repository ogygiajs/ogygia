---
'@ogygia/core': patch
'@ogygia/rewrite': patch
---

A rewrite sheet sent in an earlier streamed chunk now stays on a navigation that keeps a region from a later chunk that asked for it: the document tail names those later regions.

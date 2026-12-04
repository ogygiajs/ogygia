---
'@ogygia/rewrite': patch
---

A later chunk's restore still reads the whole document when the last restore ran inside a table, where the parser may move later content before it.

---
'@ogygia/rewrite': patch
---

A streamed page's later chunk restores only what arrived since the last restore, instead of reading the whole document about five times per chunk; when the last restore ran inside a table, where the parser may move later content before it, the restore still reads the whole document.

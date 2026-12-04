---
'@ogygia/rewrite': patch
---

A streamed page's later chunk restores only what arrived since the last restore, instead of reading the whole document about five times per chunk; a chunk whose host the parser may move before an open table still restores the whole document.
